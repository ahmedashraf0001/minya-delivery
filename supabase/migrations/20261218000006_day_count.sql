-- The end-of-day count («الجرد»): what each courier owes the office for the day, and what the office should look at.
-- Owner decisions of 2026-12-18. Contract: docs/ADMIN_SECTIONS_API.md, section "Day count".
--
-- 1. The office's share of the delivery fee: a city default and per-courier overrides.
-- 2. The share rule in force is copied onto each order when it is created, so a later change never touches it.
-- 3. Review ticks and saved day reports.
-- 4. Helpers: the share of one order, the day's orders as the count sees them, the JSON documents.
-- 5. api.admin_day_count, api.admin_close_day, api.admin_day_report, api.admin_set_share, api.admin_review_tick.
--
-- The courier buys with their own money and collects the price and the delivery fee from the customer. What they owe
-- the office for a day is the office's share of the fees of the day's delivered orders, plus the fines they collected
-- on the day's orders (fines are the office's money). The day is the Cairo calendar day the order was created.

-- 1 --------------------------------------------------------------------------------------------------------

-- The mode is percent (value is a percentage of the fee, 0 to 100, two decimals at most), fixed (value is piastres per
-- order, a whole number, never more than the fee) or none (the courier keeps the whole fee).
-- Every city starts with none, so nothing changes for anyone until the office sets a share.
ALTER TABLE app.settings
  ADD COLUMN office_share_mode text NOT NULL DEFAULT 'none',
  ADD COLUMN office_share_value numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN office_share_updated_at timestamptz;

ALTER TABLE app.settings
  ADD CONSTRAINT settings_office_share_mode_valid CHECK (office_share_mode IN ('percent', 'fixed', 'none')),
  ADD CONSTRAINT settings_office_share_value_valid CHECK (
    office_share_value >= 0
    AND (office_share_mode <> 'percent' OR office_share_value <= 100)
    AND (office_share_mode <> 'fixed' OR office_share_value = trunc(office_share_value))
  );

CREATE TABLE app.courier_office_shares (
  courier_id uuid PRIMARY KEY REFERENCES app.couriers(id) ON DELETE CASCADE,
  city_id uuid NOT NULL REFERENCES app.cities(id),
  mode text NOT NULL
    CONSTRAINT courier_office_shares_mode_valid CHECK (mode IN ('percent', 'fixed', 'none')),
  value numeric(12, 2) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app.profiles(id),
  CONSTRAINT courier_office_shares_value_valid CHECK (
    value >= 0
    AND (mode <> 'percent' OR value <= 100)
    AND (mode <> 'fixed' OR value = trunc(value))
  )
);

CREATE INDEX ix_courier_office_shares_city_id ON app.courier_office_shares (city_id);
CREATE INDEX ix_courier_office_shares_updated_by ON app.courier_office_shares (updated_by);

ALTER TABLE app.courier_office_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.courier_office_shares FORCE ROW LEVEL SECURITY;

-- 2 --------------------------------------------------------------------------------------------------------

-- The rules in force when the order was created: {"city": {"mode","value"}, "couriers": {"<courier id>": {...}}}.
-- The courier is not known yet at creation, so every override of the city is kept; the count picks the one of the
-- courier who carried the order. Orders created before this migration have null here and count with the city default
-- this migration set, which is none: no office share.
ALTER TABLE app.orders ADD COLUMN office_share_rule jsonb;

-- The share rules of a city right now, in the shape kept on an order.
CREATE FUNCTION app.office_share_rule_now(p_city_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'city', (
      SELECT jsonb_build_object('mode', s.office_share_mode, 'value', trim_scale(s.office_share_value))
      FROM app.settings s WHERE s.city_id = p_city_id
    ),
    'couriers', coalesce((
      SELECT jsonb_object_agg(c.courier_id::text, jsonb_build_object('mode', c.mode, 'value', trim_scale(c.value)))
      FROM app.courier_office_shares c WHERE c.city_id = p_city_id
    ), '{}'::jsonb)
  );
$$;

-- Set on insert and kept as it is on every update, so an order's share never changes after it is created.
CREATE FUNCTION app.orders_keep_office_share_rule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.office_share_rule := app.office_share_rule_now(NEW.city_id);
  ELSE
    NEW.office_share_rule := OLD.office_share_rule;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER orders_office_share_rule
  BEFORE INSERT OR UPDATE OF office_share_rule ON app.orders
  FOR EACH ROW EXECUTE FUNCTION app.orders_keep_office_share_rule();

REVOKE ALL ON FUNCTION app.office_share_rule_now(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.orders_keep_office_share_rule() FROM PUBLIC, anon, authenticated;

-- 3 --------------------------------------------------------------------------------------------------------

-- «اتراجع»: the office looked at this order in this review group. Kept per order and group; untick deletes the row.
CREATE TABLE app.day_review_ticks (
  order_id uuid NOT NULL REFERENCES app.orders(id) ON DELETE CASCADE,
  grp text NOT NULL
    CONSTRAINT day_review_ticks_grp_valid CHECK (
      grp IN ('price_by_phone', 'price_refused', 'cancelled_at_shop', 'fine_due', 'open', 'no_receipt')
    ),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  done_by uuid REFERENCES app.profiles(id),
  done_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, grp)
);

CREATE INDEX ix_day_review_ticks_city_id ON app.day_review_ticks (city_id);
CREATE INDEX ix_day_review_ticks_done_by ON app.day_review_ticks (done_by);

ALTER TABLE app.day_review_ticks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.day_review_ticks FORCE ROW LEVEL SECURITY;

-- A closed day: who closed it, when, and the totals and per-courier rows at that moment. Closing locks nothing and
-- carries nothing over; closing again replaces the row.
CREATE TABLE app.day_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  day date NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES app.profiles(id),
  totals jsonb NOT NULL,
  couriers jsonb NOT NULL,
  CONSTRAINT day_reports_one_per_day UNIQUE (city_id, day)
);

CREATE INDEX ix_day_reports_closed_by ON app.day_reports (closed_by);

ALTER TABLE app.day_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.day_reports FORCE ROW LEVEL SECURITY;

-- 4 --------------------------------------------------------------------------------------------------------

-- The office's share of one fee under a kept rule: the courier's override if the rule has one, else the city's.
-- Percent rounds to whole piastres, half up; fixed never takes more than the fee.
CREATE FUNCTION app.office_share_of(p_rule jsonb, p_courier_id uuid, p_fee bigint)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_rule jsonb := coalesce(
    CASE WHEN p_courier_id IS NULL THEN NULL ELSE p_rule -> 'couriers' -> (p_courier_id::text) END,
    p_rule -> 'city'
  );
  v_value numeric := coalesce((v_rule ->> 'value')::numeric, 0);
BEGIN
  IF p_fee IS NULL OR p_fee <= 0 OR v_rule IS NULL THEN
    RETURN 0;
  END IF;
  RETURN CASE v_rule ->> 'mode'
    WHEN 'percent' THEN round(p_fee * v_value / 100)::bigint
    WHEN 'fixed' THEN least(v_value::bigint, p_fee)
    ELSE 0
  END;
END;
$$;

-- The day's orders of a city as the count sees them, oldest first.
-- kind: delivered; open (still running); price_refused (the customer said no to the price); cancelled_at_shop
-- (cancelled once the courier had reached the shop); cancelled_early (cancelled before that, free); no_courier
-- (nobody accepted); ended (any other end: item not found, refused at the door, failed).
CREATE FUNCTION app.day_count_orders(p_city_id uuid, p_start timestamptz, p_end timestamptz)
RETURNS TABLE (
  id uuid,
  created_at timestamptz,
  state text,
  kind text,
  customer_name text,
  courier_id uuid,
  courier_name text,
  fee bigint,
  price bigint,
  collected bigint,
  office_share bigint,
  price_by text,
  refused_by text,
  end_actor text,
  paid_cancel boolean,
  fine_id uuid,
  fine_amount bigint,
  fine_status text,
  fine_role text,
  has_receipt boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    o.id,
    o.created_at,
    o.state,
    CASE
      WHEN o.state = 'delivered' THEN 'delivered'
      WHEN app.order_group(o.state) = 'active' THEN 'open'
      WHEN o.state = 'cancelled' AND le.action = 'reject_price' THEN 'price_refused'
      WHEN o.state = 'cancelled'
           AND le.from_state IN ('at_source', 'price_pending', 'purchased', 'on_the_way', 'arrived')
        THEN 'cancelled_at_shop'
      WHEN o.state = 'cancelled' THEN 'cancelled_early'
      WHEN o.state = 'unavailable' AND le.reason = 'no_courier' THEN 'no_courier'
      ELSE 'ended'
    END,
    nullif(cust.name, ''),
    o.courier_id,
    nullif(cour.name, ''),
    o.delivery_fee_piastres,
    coalesce(o.approved_price_piastres, o.quoted_price_piastres),
    o.collected_piastres,
    CASE WHEN o.state = 'delivered'
         THEN app.office_share_of(o.office_share_rule, o.courier_id, o.delivery_fee_piastres)
         ELSE 0 END,
    (
      SELECT e.payload ->> 'by' FROM app.order_events e
      WHERE e.order_id = o.id AND e.action = 'approve_price' AND e.payload ->> 'by' IN ('phone', 'whatsapp')
      ORDER BY e.version DESC LIMIT 1
    ),
    CASE WHEN le.action = 'reject_price' AND le.payload ->> 'by' IN ('phone', 'whatsapp') THEN le.payload ->> 'by' END,
    CASE WHEN app.order_group(o.state) <> 'active' AND o.state <> 'delivered' THEN le.actor_role END,
    o.state = 'cancelled' AND (
      le.action = 'reject_price'
      OR (le.action = 'cancel' AND le.actor_role = 'customer' AND le.from_state IN ('at_source', 'price_pending'))
    ),
    f.id,
    f.amount_piastres,
    f.status,
    f.settled_role,
    EXISTS (SELECT 1 FROM app.order_attachments t WHERE t.order_id = o.id AND t.kind = 'receipt')
  FROM app.orders o
  LEFT JOIN app.profiles cust ON cust.id = o.customer_id
  LEFT JOIN app.profiles cour ON cour.id = o.courier_id
  LEFT JOIN app.customer_fines f ON f.order_id = o.id
  LEFT JOIN LATERAL (
    SELECT e.action, e.from_state, e.actor_role, e.reason, e.payload
    FROM app.order_events e WHERE e.order_id = o.id ORDER BY e.version DESC LIMIT 1
  ) le ON true
  WHERE o.city_id = p_city_id
    AND o.created_at >= p_start
    AND o.created_at < p_end
  ORDER BY o.created_at, o.id;
$$;

-- The share settings of a city: the default, the overrides, and the city's couriers to pick one from.
CREATE FUNCTION app.office_share_json(p_city_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'city_name', (SELECT ci.name FROM app.cities ci WHERE ci.id = p_city_id),
    'city', jsonb_build_object(
      'mode', s.office_share_mode,
      'value', trim_scale(s.office_share_value),
      'updated_at', app.iso_utc(s.office_share_updated_at)
    ),
    'overrides', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'courier_id', c.courier_id,
        'name', nullif(p.name, ''),
        'mode', c.mode,
        'value', trim_scale(c.value),
        'updated_at', app.iso_utc(c.updated_at)
      ) ORDER BY p.name, c.courier_id)
      FROM app.courier_office_shares c
      JOIN app.profiles p ON p.id = c.courier_id
      WHERE c.city_id = p_city_id
    ), '[]'::jsonb),
    'couriers', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', nullif(p.name, '')) ORDER BY p.name, c.id)
      FROM app.couriers c
      JOIN app.profiles p ON p.id = c.id
      WHERE c.city_id = p_city_id AND c.active
    ), '[]'::jsonb)
  )
  FROM app.settings s
  WHERE s.city_id = p_city_id;
$$;

-- A saved day report, or null.
CREATE FUNCTION app.day_report_json(p_city_id uuid, p_day date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'day', to_char(r.day, 'YYYY-MM-DD'),
    'closed_at', app.iso_utc(r.closed_at),
    'closed_by_name', nullif(p.name, ''),
    'totals', r.totals,
    'couriers', r.couriers
  )
  FROM app.day_reports r
  LEFT JOIN app.profiles p ON p.id = r.closed_by
  WHERE r.city_id = p_city_id AND r.day = p_day;
$$;

-- The day asked for, today when null. A day after today is refused.
CREATE FUNCTION app.count_day(p_day date)
RETURNS date
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
BEGIN
  IF p_day IS NULL THEN
    RETURN v_today;
  END IF;
  IF p_day > v_today OR p_day < v_today - 3660 THEN
    RAISE EXCEPTION 'invalid_payload:day' USING ERRCODE = 'PT400';
  END IF;
  RETURN p_day;
END;
$$;

REVOKE ALL ON FUNCTION app.office_share_of(jsonb, uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.day_count_orders(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.office_share_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.day_report_json(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.count_day(date) FROM PUBLIC, anon, authenticated;

-- 5 --------------------------------------------------------------------------------------------------------

-- GET /v1/admin/day-count?day=: totals, one row per courier with their orders, the review groups, the share settings
-- and the saved report's header.
CREATE FUNCTION api.admin_day_count(p_day date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_day date := app.count_day(p_day);
  v_back integer := (now() AT TIME ZONE 'Africa/Cairo')::date - v_day;
  v_start timestamptz := app.cairo_day_start(v_back);
  v_end timestamptz := app.cairo_day_start(v_back - 1);
  v_result jsonb;
BEGIN
  WITH o AS (
    SELECT d.*, upper(left(d.id::text, 8)) AS code
    FROM app.day_count_orders(v_city, v_start, v_end) d
  ),
  ord_rows AS (
    SELECT o.*,
      jsonb_build_object(
        'id', o.id,
        'code', o.code,
        'created_at', app.iso_utc(o.created_at),
        'state', o.state,
        'kind', o.kind,
        'customer_name', o.customer_name,
        'price_piastres', o.price,
        'fee_piastres', o.fee,
        'office_share_piastres', o.office_share,
        'price_by', o.price_by,
        'paid_cancel', o.paid_cancel,
        'has_receipt', o.has_receipt,
        'fine', CASE WHEN o.fine_id IS NULL THEN NULL ELSE jsonb_build_object(
          'id', o.fine_id, 'amount_piastres', o.fine_amount, 'status', o.fine_status, 'settled_role', o.fine_role
        ) END
      ) AS j
    FROM o
  ),
  per_courier AS (
    SELECT r.courier_id,
      max(r.courier_name) AS name,
      count(*) FILTER (WHERE r.kind = 'delivered') AS delivered,
      coalesce(sum(r.price) FILTER (WHERE r.kind = 'delivered'), 0) AS bought,
      coalesce(sum(r.collected) FILTER (WHERE r.kind = 'delivered'), 0) AS collected,
      coalesce(sum(r.fee) FILTER (WHERE r.kind = 'delivered'), 0) AS fees,
      coalesce(sum(r.office_share), 0) AS share,
      coalesce(sum(r.fine_amount) FILTER (WHERE r.fine_status = 'paid' AND r.fine_role = 'courier'), 0) AS fines,
      jsonb_agg(r.j ORDER BY r.created_at, r.id) AS orders
    FROM ord_rows r
    WHERE r.courier_id IS NOT NULL
    GROUP BY r.courier_id
  ),
  rev AS (
    SELECT 'price_by_phone' AS grp, o.*, o.price AS amount, o.price_by AS answer_by FROM o WHERE o.price_by IS NOT NULL
    UNION ALL
    SELECT 'price_refused', o.*, o.price, o.refused_by FROM o WHERE o.kind = 'price_refused'
    UNION ALL
    SELECT 'cancelled_at_shop', o.*, o.fine_amount, NULL FROM o WHERE o.kind = 'cancelled_at_shop'
    UNION ALL
    SELECT 'fine_due', o.*, o.fine_amount, NULL FROM o WHERE o.fine_status = 'due'
    UNION ALL
    SELECT 'open', o.*, NULL, NULL FROM o WHERE o.kind = 'open'
    UNION ALL
    SELECT 'no_receipt', o.*, o.price, NULL FROM o WHERE o.kind = 'delivered' AND NOT o.has_receipt
  ),
  groups (n, grp) AS (
    VALUES (1, 'price_by_phone'), (2, 'price_refused'), (3, 'cancelled_at_shop'), (4, 'fine_due'), (5, 'open'),
           (6, 'no_receipt')
  )
  SELECT jsonb_build_object(
    'day', to_char(v_day, 'YYYY-MM-DD'),
    'today', v_back = 0,
    'totals', (
      SELECT jsonb_build_object(
        'orders', count(*),
        'delivered', count(*) FILTER (WHERE kind = 'delivered'),
        'cancelled', count(*) FILTER (WHERE kind IN ('price_refused', 'cancelled_at_shop', 'cancelled_early', 'ended')),
        'no_courier', count(*) FILTER (WHERE kind = 'no_courier'),
        'open', count(*) FILTER (WHERE kind = 'open'),
        'bought_piastres', coalesce(sum(price) FILTER (WHERE kind = 'delivered'), 0),
        'collected_piastres', coalesce(sum(collected) FILTER (WHERE kind = 'delivered'), 0),
        'fees_piastres', coalesce(sum(fee) FILTER (WHERE kind = 'delivered'), 0),
        'office_share_piastres', coalesce(sum(office_share), 0),
        'fines_paid_piastres', coalesce(sum(fine_amount) FILTER (WHERE fine_status = 'paid'), 0),
        'fines_due_piastres', coalesce(sum(fine_amount) FILTER (WHERE fine_status = 'due'), 0),
        'fines_collected_piastres',
          coalesce(sum(fine_amount) FILTER (WHERE fine_status = 'paid' AND fine_role = 'courier'), 0),
        'owed_piastres', coalesce(sum(office_share), 0)
          + coalesce(sum(fine_amount) FILTER (WHERE fine_status = 'paid' AND fine_role = 'courier'), 0)
      )
      FROM o
    ),
    'couriers', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'courier_id', c.courier_id,
        'name', c.name,
        'rule', jsonb_build_object(
          'mode', coalesce(cs.mode, st.office_share_mode),
          'value', trim_scale(coalesce(cs.value, st.office_share_value)),
          'own', cs.courier_id IS NOT NULL
        ),
        'delivered', c.delivered,
        'bought_piastres', c.bought,
        'collected_piastres', c.collected,
        'fees_piastres', c.fees,
        'office_share_piastres', c.share,
        'fines_collected_piastres', c.fines,
        'owed_piastres', c.share + c.fines,
        'orders', c.orders
      ) ORDER BY c.name, c.courier_id)
      FROM per_courier c
      LEFT JOIN app.courier_office_shares cs ON cs.courier_id = c.courier_id
      LEFT JOIN app.settings st ON st.city_id = v_city
    ), '[]'::jsonb),
    'review', (
      SELECT jsonb_agg(jsonb_build_object(
        'group', g.grp,
        'items', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'order_id', r.id,
            'code', r.code,
            'created_at', app.iso_utc(r.created_at),
            'customer_name', r.customer_name,
            'courier_name', r.courier_name,
            'state', r.state,
            'amount_piastres', r.amount,
            'by', r.answer_by,
            'paid_cancel', r.paid_cancel,
            'end_actor', r.end_actor,
            'fine', CASE WHEN r.fine_id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', r.fine_id, 'amount_piastres', r.fine_amount, 'status', r.fine_status, 'settled_role', r.fine_role
            ) END,
            'done', EXISTS (SELECT 1 FROM app.day_review_ticks t WHERE t.order_id = r.id AND t.grp = r.grp)
          ) ORDER BY r.created_at, r.id)
          FROM rev r
          WHERE r.grp = g.grp
        ), '[]'::jsonb)
      ) ORDER BY g.n)
      FROM groups g
    ),
    'share', app.office_share_json(v_city),
    'report', (
      SELECT jsonb_build_object('closed_at', app.iso_utc(dr.closed_at), 'closed_by_name', nullif(p.name, ''))
      FROM app.day_reports dr
      LEFT JOIN app.profiles p ON p.id = dr.closed_by
      WHERE dr.city_id = v_city AND dr.day = v_day
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- POST /v1/admin/day-count/close {day}: saves the count as the day's report, replacing an earlier one.
CREATE FUNCTION api.admin_close_day(p_day date)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_doc jsonb;
BEGIN
  IF p_day IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:day' USING ERRCODE = 'PT400';
  END IF;
  v_doc := api.admin_day_count(p_day);

  INSERT INTO app.day_reports (city_id, day, closed_at, closed_by, totals, couriers)
  VALUES (v_city, p_day, now(), auth.uid(), v_doc -> 'totals', v_doc -> 'couriers')
  ON CONFLICT (city_id, day) DO UPDATE SET
    closed_at = EXCLUDED.closed_at,
    closed_by = EXCLUDED.closed_by,
    totals = EXCLUDED.totals,
    couriers = EXCLUDED.couriers;

  RETURN app.day_report_json(v_city, p_day);
END;
$$;

-- GET /v1/admin/day-report?day=: the saved report of the day, or null when the day was never closed.
CREATE FUNCTION api.admin_day_report(p_day date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
BEGIN
  IF p_day IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:day' USING ERRCODE = 'PT400';
  END IF;
  RETURN app.day_report_json(v_city, app.count_day(p_day));
END;
$$;

-- POST /v1/admin/share: the city default (no courier) or one courier's override. Mode city removes the override.
-- Counts only for orders created from now on.
CREATE FUNCTION api.admin_set_share(p_mode text, p_value numeric DEFAULT NULL, p_courier_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_value numeric;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('percent', 'fixed', 'none', 'city')
     OR (p_mode = 'city' AND p_courier_id IS NULL) THEN
    RAISE EXCEPTION 'invalid_payload:mode' USING ERRCODE = 'PT400';
  END IF;
  IF p_mode = 'percent' AND (p_value IS NULL OR p_value < 0 OR p_value > 100 OR p_value <> round(p_value, 2)) THEN
    RAISE EXCEPTION 'invalid_payload:value' USING ERRCODE = 'PT400';
  END IF;
  IF p_mode = 'fixed' AND (p_value IS NULL OR p_value < 0 OR p_value > 100000000 OR p_value <> trunc(p_value)) THEN
    RAISE EXCEPTION 'invalid_payload:value' USING ERRCODE = 'PT400';
  END IF;
  v_value := CASE WHEN p_mode IN ('percent', 'fixed') THEN p_value ELSE 0 END;

  IF p_courier_id IS NULL THEN
    UPDATE app.settings
    SET office_share_mode = p_mode, office_share_value = v_value, office_share_updated_at = now(), updated_at = now()
    WHERE city_id = v_city;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM app.couriers c WHERE c.id = p_courier_id AND c.city_id = v_city) THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;
    IF p_mode = 'city' THEN
      DELETE FROM app.courier_office_shares c WHERE c.courier_id = p_courier_id;
    ELSE
      INSERT INTO app.courier_office_shares (courier_id, city_id, mode, value, updated_at, updated_by)
      VALUES (p_courier_id, v_city, p_mode, v_value, now(), auth.uid())
      ON CONFLICT (courier_id) DO UPDATE SET
        mode = EXCLUDED.mode,
        value = EXCLUDED.value,
        updated_at = EXCLUDED.updated_at,
        updated_by = EXCLUDED.updated_by;
    END IF;
  END IF;

  RETURN app.office_share_json(v_city);
END;
$$;

-- POST /v1/admin/review-tick {order_id, group, done}: «اتراجع» on or off for one order in one review group.
CREATE FUNCTION api.admin_review_tick(p_order_id uuid, p_group text, p_done boolean)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
BEGIN
  IF p_group IS NULL
     OR p_group NOT IN ('price_by_phone', 'price_refused', 'cancelled_at_shop', 'fine_due', 'open', 'no_receipt') THEN
    RAISE EXCEPTION 'invalid_payload:group' USING ERRCODE = 'PT400';
  END IF;
  IF p_done IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:done' USING ERRCODE = 'PT400';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.orders o WHERE o.id = p_order_id AND o.city_id = v_city) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  IF p_done THEN
    INSERT INTO app.day_review_ticks (order_id, grp, city_id, done_by, done_at)
    VALUES (p_order_id, p_group, v_city, auth.uid(), now())
    ON CONFLICT (order_id, grp) DO UPDATE SET done_by = EXCLUDED.done_by, done_at = EXCLUDED.done_at;
  ELSE
    DELETE FROM app.day_review_ticks t WHERE t.order_id = p_order_id AND t.grp = p_group;
  END IF;

  RETURN jsonb_build_object('order_id', p_order_id, 'group', p_group, 'done', p_done);
END;
$$;

-- Grants ---------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION api.admin_day_count(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_close_day(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_day_report(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_set_share(text, numeric, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_review_tick(uuid, text, boolean) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION api.admin_day_count(date) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_close_day(date) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_day_report(date) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_set_share(text, numeric, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_review_tick(uuid, text, boolean) TO authenticated;
