-- The reads and shop edits behind the dashboard sections: orders, couriers, shops, numbers.
-- Contract: docs/ADMIN_SECTIONS_API.md. Every function answers one jsonb document, needs an admin, and only sees the
-- admin's city.
--
-- 1. Helpers: the admin check, periods in Cairo time, timestamps as UTC text.
-- 2. api.admin_orders, api.admin_order_timeline.
-- 3. api.admin_courier_stats.
-- 4. api.admin_shops, api.admin_update_shop, api.admin_merge_shop.
-- 5. api.admin_numbers.
-- 6. Indexes for the period reads.

-- 1 --------------------------------------------------------------------------------------------------------

-- The admin's city. Anyone who is not an admin with a city is refused.
CREATE FUNCTION app.admin_city_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  v_city := app.current_user_city_id();
  IF app.current_user_role() IS DISTINCT FROM 'admin' OR v_city IS NULL THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  RETURN v_city;
END;
$$;

-- How many days a period covers: today 1, week 7, month 30, quarter 90. Anything not in p_allowed is refused.
CREATE FUNCTION app.period_days(p_period text, p_allowed text[])
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF p_period IS NULL OR NOT (p_period = ANY (p_allowed)) THEN
    RAISE EXCEPTION 'invalid_payload:period' USING ERRCODE = 'PT400';
  END IF;
  RETURN CASE p_period WHEN 'today' THEN 1 WHEN 'week' THEN 7 WHEN 'month' THEN 30 ELSE 90 END;
END;
$$;

-- Midnight, Cairo time, p_back days before today.
CREATE FUNCTION app.cairo_day_start(p_back integer)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (((now() AT TIME ZONE 'Africa/Cairo')::date - p_back)::timestamp) AT TIME ZONE 'Africa/Cairo';
$$;

-- A time as text in UTC with microseconds, so it can be handed back as a cursor without losing a digit.
CREATE FUNCTION app.iso_utc(p_at timestamptz)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
$$;

-- The state groups of the order list.
CREATE FUNCTION app.order_group(p_state text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_state = 'delivered' THEN 'delivered'
    WHEN p_state IN ('cancelled', 'unavailable', 'failed') THEN 'cancelled'
    WHEN p_state = 'refused' THEN 'refused'
    ELSE 'active'
  END;
$$;

-- One shop as the dashboard lists it.
CREATE FUNCTION app.admin_shop_json(p_shop_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', s.id,
    'name', s.name,
    'category', s.category,
    'lat', extensions.ST_Y(s.point),
    'lng', extensions.ST_X(s.point),
    'source', s.source,
    'confirmed', s.confirmed,
    'active', s.active,
    'purchases', s.purchases,
    'also_sells', to_jsonb(s.also_sells),
    'added_by_name', (SELECT nullif(p.name, '') FROM app.profiles p WHERE p.id = s.added_by),
    'created_at', app.iso_utc(s.created_at),
    'last_purchase_at', (
      SELECT app.iso_utc(max(sp.created_at)) FROM app.shop_purchases sp WHERE sp.shop_id = s.id
    )
  )
  FROM app.shops s
  WHERE s.id = p_shop_id;
$$;

REVOKE ALL ON FUNCTION app.admin_city_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.period_days(text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.cairo_day_start(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.iso_utc(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.order_group(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.admin_shop_json(uuid) FROM PUBLIC, anon, authenticated;

-- 2 --------------------------------------------------------------------------------------------------------

CREATE FUNCTION api.admin_orders(
  p_period text DEFAULT 'today',
  p_state text DEFAULT 'all',
  p_q text DEFAULT NULL,
  p_before timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_start timestamptz := app.cairo_day_start(app.period_days(p_period, ARRAY['today', 'week', 'month', 'quarter']) - 1);
  v_q text := nullif(lower(trim(coalesce(p_q, ''))), '');
  v_limit integer := coalesce(p_limit, 50);
  v_result jsonb;
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('all', 'delivered', 'cancelled', 'refused', 'active') THEN
    RAISE EXCEPTION 'invalid_payload:state' USING ERRCODE = 'PT400';
  END IF;
  IF length(coalesce(p_q, '')) > 80 THEN
    RAISE EXCEPTION 'invalid_payload:q' USING ERRCODE = 'PT400';
  END IF;
  IF v_limit < 1 OR v_limit > 100 THEN
    RAISE EXCEPTION 'invalid_payload:limit' USING ERRCODE = 'PT400';
  END IF;

  WITH base AS (
    SELECT o.id, o.created_at, o.state, o.request_text, o.collected_piastres, o.amount_due_piastres,
           cust.name AS customer_name, cour.name AS courier_name, app.order_group(o.state) AS grp
    FROM app.orders o
    JOIN app.profiles cust ON cust.id = o.customer_id
    LEFT JOIN app.profiles cour ON cour.id = o.courier_id
    WHERE o.city_id = v_city
      AND o.created_at >= v_start
      AND (
        v_q IS NULL
        OR position(v_q IN lower(o.request_text)) > 0
        OR position(v_q IN lower(cust.name)) > 0
        OR position(v_q IN lower(coalesce(cour.name, ''))) > 0
        OR position(v_q IN lower(left(o.id::text, 8))) > 0
      )
  ),
  page AS (
    SELECT * FROM base b
    WHERE (p_state = 'all' OR b.grp = p_state)
      AND (p_before IS NULL OR b.created_at < p_before)
    ORDER BY b.created_at DESC, b.id DESC
    LIMIT v_limit + 1
  ),
  shown AS (
    SELECT * FROM page ORDER BY created_at DESC, id DESC LIMIT v_limit
  ),
  detail AS (
    SELECT s.*, le.created_at AS last_at, le.reason AS last_reason
    FROM shown s
    LEFT JOIN LATERAL (
      SELECT e.created_at, e.reason FROM app.order_events e WHERE e.order_id = s.id ORDER BY e.version DESC LIMIT 1
    ) le ON true
  )
  SELECT jsonb_build_object(
    'counts', (
      SELECT jsonb_build_object(
        'all', count(*),
        'delivered', count(*) FILTER (WHERE grp = 'delivered'),
        'cancelled', count(*) FILTER (WHERE grp = 'cancelled'),
        'refused', count(*) FILTER (WHERE grp = 'refused'),
        'active', count(*) FILTER (WHERE grp = 'active')
      ) FROM base
    ),
    'orders', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'code', upper(left(r.id::text, 8)),
        'request_text', r.request_text,
        'customer_name', r.customer_name,
        'courier_name', r.courier_name,
        'state', r.state,
        'created_at', app.iso_utc(r.created_at),
        'ended_at', CASE WHEN r.grp <> 'active' THEN app.iso_utc(r.last_at) END,
        'minutes', round(extract(epoch FROM (CASE WHEN r.grp <> 'active' THEN coalesce(r.last_at, r.created_at) ELSE now() END) - r.created_at) / 60)::int,
        'amount_piastres', coalesce(r.collected_piastres, r.amount_due_piastres),
        'end_reason', CASE WHEN r.grp NOT IN ('active', 'delivered') THEN r.last_reason END
      ) ORDER BY r.created_at DESC, r.id DESC)
      FROM detail r
    ), '[]'::jsonb),
    'next_before', CASE
      WHEN (SELECT count(*) FROM page) > v_limit THEN (SELECT app.iso_utc(min(created_at)) FROM shown)
    END
  ) INTO v_result;

  RETURN v_result;
END;
$$;

CREATE FUNCTION api.admin_order_timeline(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'order', jsonb_build_object(
      'id', o.id,
      'code', upper(left(o.id::text, 8)),
      'state', o.state,
      'request_text', o.request_text,
      'purchase_place_text', o.purchase_place_text,
      'customer_name', cust.name,
      'customer_phone', cust.phone,
      'courier_name', cour.name,
      'address', concat_ws('، ', nullif(trim(a.street), ''), nullif(trim(a.landmark), '')),
      'budget_piastres', o.budget_piastres,
      'delivery_fee_piastres', o.delivery_fee_piastres,
      'quoted_price_piastres', o.quoted_price_piastres,
      'approved_price_piastres', o.approved_price_piastres,
      'amount_due_piastres', o.amount_due_piastres,
      'collected_piastres', o.collected_piastres,
      'payment_method', o.payment_method,
      'created_at', app.iso_utc(o.created_at)
    ),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'at', app.iso_utc(e.created_at),
        'action', e.action,
        'from_state', e.from_state,
        'to_state', e.to_state,
        'actor_role', e.actor_role,
        'actor_name', nullif(ap.name, ''),
        'reason', e.reason
      ) ORDER BY e.version)
      FROM app.order_events e
      LEFT JOIN app.profiles ap ON ap.id = e.actor_id
      WHERE e.order_id = o.id
    ), '[]'::jsonb),
    'shop', (
      SELECT jsonb_build_object('id', s.id, 'name', s.name)
      FROM app.shop_purchases sp
      JOIN app.shops s ON s.id = sp.shop_id
      WHERE sp.order_id = o.id
    ),
    -- Storage paths: the Worker signs them and never hands the path out.
    'photos', coalesce((
      SELECT jsonb_agg(jsonb_build_object('kind', t.kind, 'path', t.storage_path) ORDER BY t.created_at, t.id)
      FROM app.order_attachments t
      WHERE t.order_id = o.id
    ), '[]'::jsonb)
  ) INTO v_result
  FROM app.orders o
  JOIN app.profiles cust ON cust.id = o.customer_id
  LEFT JOIN app.profiles cour ON cour.id = o.courier_id
  JOIN app.addresses a ON a.id = o.address_id
  WHERE o.id = p_order_id AND o.city_id = v_city;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  RETURN v_result;
END;
$$;

-- 3 --------------------------------------------------------------------------------------------------------

CREATE FUNCTION api.admin_courier_stats(p_period text DEFAULT 'today')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_start timestamptz := app.cairo_day_start(app.period_days(p_period, ARRAY['today', 'week', 'month', 'quarter']) - 1);
  v_result jsonb;
BEGIN
  WITH cs AS (
    SELECT c.id, pr.name,
           EXISTS (
             SELECT 1 FROM app.orders o WHERE o.courier_id = c.id AND app.is_active_order_state(o.state)
           ) AS busy,
           EXISTS (
             SELECT 1 FROM app.shifts s WHERE s.courier_id = c.id AND s.ended_at IS NULL
           ) AS on_shift
    FROM app.couriers c
    JOIN app.profiles pr ON pr.id = c.id
    WHERE c.city_id = v_city AND c.active
  ),
  del AS (
    SELECT o.courier_id,
           count(*) AS delivered,
           avg(extract(epoch FROM (e.at - o.created_at)) / 60) AS avg_minutes,
           coalesce(sum(o.delivery_fee_piastres), 0) AS fees,
           coalesce(sum(o.collected_piastres), 0) AS collected
    FROM app.orders o
    JOIN LATERAL (
      SELECT max(ev.created_at) AS at FROM app.order_events ev WHERE ev.order_id = o.id AND ev.to_state = 'delivered'
    ) e ON true
    WHERE o.city_id = v_city AND o.state = 'delivered' AND e.at >= v_start
    GROUP BY o.courier_id
  ),
  offs AS (
    SELECT d.courier_id,
           count(*) AS offers,
           count(*) FILTER (WHERE d.status = 'accepted') AS accepted
    FROM app.dispatch_offers d
    WHERE d.city_id = v_city AND d.created_at >= v_start
    GROUP BY d.courier_id
  ),
  stats AS (
    SELECT cs.id, cs.name,
           CASE WHEN cs.busy THEN 'busy' WHEN cs.on_shift THEN 'free' ELSE 'off' END AS state,
           coalesce(del.delivered, 0) AS delivered,
           round(del.avg_minutes)::int AS avg_minutes,
           coalesce(offs.offers, 0) AS offers,
           coalesce(offs.accepted, 0) AS accepted,
           coalesce(del.fees, 0) AS fees,
           coalesce(del.collected, 0) AS collected,
           cs.on_shift
    FROM cs
    LEFT JOIN del ON del.courier_id = cs.id
    LEFT JOIN offs ON offs.courier_id = cs.id
  ),
  city_offers AS (
    SELECT
      avg(extract(epoch FROM (d.responded_at - d.created_at))) FILTER (WHERE d.status = 'accepted') AS accept_seconds,
      count(*) FILTER (WHERE d.status = 'accepted') AS accepted,
      count(*) FILTER (WHERE d.status IN ('accepted', 'declined', 'expired')) AS answered
    FROM app.dispatch_offers d
    WHERE d.city_id = v_city AND d.created_at >= v_start
  )
  SELECT jsonb_build_object(
    'summary', jsonb_build_object(
      'couriers', (SELECT count(*) FROM stats),
      'on_shift', (SELECT count(*) FROM stats WHERE on_shift),
      'free', (SELECT count(*) FROM stats WHERE state = 'free'),
      'avg_accept_seconds', (SELECT round(accept_seconds)::int FROM city_offers),
      'accept_ratio', (SELECT CASE WHEN answered > 0 THEN round(accepted::numeric / answered, 3) END FROM city_offers),
      'collected_piastres', (SELECT coalesce(sum(collected), 0) FROM stats)
    ),
    'couriers', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'courier_id', r.id,
        'name', r.name,
        'state', r.state,
        'delivered', r.delivered,
        'avg_delivery_minutes', r.avg_minutes,
        'offers', r.offers,
        'offers_accepted', r.accepted,
        'fees_piastres', r.fees,
        'collected_piastres', r.collected
      ) ORDER BY (r.state = 'off'), r.name, r.id)
      FROM stats r
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- 4 --------------------------------------------------------------------------------------------------------

CREATE FUNCTION api.admin_shops(p_filter text DEFAULT 'all', p_q text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_key text := nullif(app.shop_name_key(coalesce(p_q, '')), '');
  v_new_since timestamptz := now() - interval '7 days';
  v_result jsonb;
BEGIN
  IF p_filter IS NULL OR p_filter NOT IN ('all', 'unconfirmed', 'new') THEN
    RAISE EXCEPTION 'invalid_payload:filter' USING ERRCODE = 'PT400';
  END IF;
  IF length(coalesce(p_q, '')) > 80 THEN
    RAISE EXCEPTION 'invalid_payload:q' USING ERRCODE = 'PT400';
  END IF;

  WITH base AS (
    SELECT s.id, s.purchases, s.created_at, NOT s.confirmed AS unconfirmed, s.created_at >= v_new_since AS is_new
    FROM app.shops s
    WHERE s.city_id = v_city AND s.active
      AND (v_key IS NULL OR position(v_key IN app.shop_name_key(s.name)) > 0)
  ),
  page AS (
    SELECT * FROM base b
    WHERE p_filter = 'all' OR (p_filter = 'unconfirmed' AND b.unconfirmed) OR (p_filter = 'new' AND b.is_new)
    ORDER BY b.purchases DESC, b.created_at DESC, b.id
    LIMIT 2000
  )
  SELECT jsonb_build_object(
    'counts', (
      SELECT jsonb_build_object(
        'all', count(*),
        'unconfirmed', count(*) FILTER (WHERE unconfirmed),
        'new', count(*) FILTER (WHERE is_new)
      ) FROM base
    ),
    'shops', coalesce((
      SELECT jsonb_agg(app.admin_shop_json(p.id) ORDER BY p.purchases DESC, p.created_at DESC, p.id) FROM page p
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- Any of the fields can be left null to keep it as it is. lat and lng come together.
CREATE FUNCTION api.admin_update_shop(
  p_shop_id uuid,
  p_name text DEFAULT NULL,
  p_category text DEFAULT NULL,
  p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL,
  p_confirmed boolean DEFAULT NULL,
  p_active boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_shop app.shops%ROWTYPE;
  -- No control characters or list separators: the name goes into the model's numbered list of shops.
  v_name text := CASE WHEN p_name IS NULL THEN NULL ELSE trim(regexp_replace(p_name, '[[:cntrl:]|]+', ' ', 'g')) END;
  v_point extensions.geometry;
BEGIN
  SELECT * INTO v_shop FROM app.shops s WHERE s.id = p_shop_id AND s.city_id = v_city FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  IF p_name IS NULL AND p_category IS NULL AND p_lat IS NULL AND p_lng IS NULL
     AND p_confirmed IS NULL AND p_active IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:body' USING ERRCODE = 'PT400';
  END IF;
  IF v_name IS NOT NULL AND (length(v_name) > 80 OR length(app.shop_name_key(v_name)) < 2) THEN
    RAISE EXCEPTION 'invalid_payload:name' USING ERRCODE = 'PT400';
  END IF;
  IF p_category IS NOT NULL AND NOT app.is_shop_category(p_category) THEN
    RAISE EXCEPTION 'invalid_payload:category' USING ERRCODE = 'PT400';
  END IF;
  IF p_lat IS NOT NULL OR p_lng IS NOT NULL THEN
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'invalid_payload:point' USING ERRCODE = 'PT400';
    END IF;
    v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326);
    IF NOT EXISTS (
      SELECT 1 FROM app.cities c WHERE c.id = v_city AND extensions.ST_Contains(c.bounds, v_point)
    ) THEN
      RAISE EXCEPTION 'guard_failed:outside_city' USING ERRCODE = 'PT422';
    END IF;
  END IF;

  UPDATE app.shops s SET
    name = coalesce(v_name, s.name),
    category = coalesce(p_category, s.category),
    point = coalesce(v_point, s.point),
    -- A person's placement is the new truth: purchases count for the place only near it from now on.
    origin_point = coalesce(v_point, s.origin_point),
    -- and purchases no longer move it (app.learn_shop keeps the place of a 'person' shop).
    source = CASE WHEN v_point IS NULL THEN s.source ELSE 'person' END,
    confirmed = CASE WHEN v_point IS NULL THEN coalesce(p_confirmed, s.confirmed) ELSE coalesce(p_confirmed, true) END,
    active = coalesce(p_active, s.active)
  WHERE s.id = v_shop.id;

  RETURN app.admin_shop_json(v_shop.id);
END;
$$;

-- The purchases of p_shop_id move to p_into, p_shop_id is turned off, and p_into learns again.
CREATE FUNCTION api.admin_merge_shop(p_shop_id uuid, p_into uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
BEGIN
  IF p_into IS NOT NULL AND p_into = p_shop_id THEN
    RAISE EXCEPTION 'invalid_payload:into' USING ERRCODE = 'PT400';
  END IF;

  -- The same lock as a courier saying where they bought, so a purchase cannot land on the shop being turned off.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('purchase-shop:' || v_city::text, 0));

  IF NOT EXISTS (SELECT 1 FROM app.shops s WHERE s.id = p_shop_id AND s.city_id = v_city AND s.active)
     OR p_into IS NULL
     OR NOT EXISTS (SELECT 1 FROM app.shops s WHERE s.id = p_into AND s.city_id = v_city AND s.active) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  UPDATE app.shop_purchases sp SET shop_id = p_into WHERE sp.shop_id = p_shop_id;
  UPDATE app.shops s SET active = false WHERE s.id = p_shop_id;
  PERFORM app.learn_shop(p_shop_id);
  PERFORM app.learn_shop(p_into);

  RETURN app.admin_shop_json(p_into);
END;
$$;

-- 5 --------------------------------------------------------------------------------------------------------

CREATE FUNCTION api.admin_numbers(p_period text DEFAULT 'week')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_days integer := app.period_days(p_period, ARRAY['week', 'month', 'quarter']);
  v_start timestamptz := app.cairo_day_start(v_days - 1);
  v_prev_start timestamptz := app.cairo_day_start(2 * v_days - 1);
  v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
  v_zero jsonb := jsonb_build_object(
    'orders', 0, 'delivered', 0, 'delivered_ratio', NULL, 'avg_minutes', NULL, 'fees_piastres', 0
  );
  v_result jsonb;
BEGIN
  WITH o AS (
    SELECT x.id, x.created_at, x.state, x.delivery_fee_piastres AS fee, x.quoted_price_piastres AS quoted,
           x.budget_piastres AS budget,
           CASE WHEN x.created_at >= v_start THEN 'cur' ELSE 'prev' END AS w,
           ev.t_approved, ev.t_accepted, ev.t_at_source, ev.t_purchased, ev.t_delivered
    FROM app.orders x
    LEFT JOIN LATERAL (
      SELECT min(e.created_at) FILTER (WHERE e.to_state = 'approved') AS t_approved,
             max(e.created_at) FILTER (WHERE e.to_state = 'accepted') AS t_accepted,
             max(e.created_at) FILTER (WHERE e.to_state = 'at_source') AS t_at_source,
             max(e.created_at) FILTER (WHERE e.to_state = 'purchased') AS t_purchased,
             max(e.created_at) FILTER (WHERE e.to_state = 'delivered') AS t_delivered
      FROM app.order_events e WHERE e.order_id = x.id
    ) ev ON true
    WHERE x.city_id = v_city AND x.created_at >= v_prev_start
  ),
  totals AS (
    SELECT w, jsonb_build_object(
      'orders', count(*),
      'delivered', count(*) FILTER (WHERE state = 'delivered'),
      'delivered_ratio', round(count(*) FILTER (WHERE state = 'delivered')::numeric / count(*), 3),
      'avg_minutes', round(avg(extract(epoch FROM (t_delivered - created_at)) / 60) FILTER (WHERE state = 'delivered'))::int,
      'fees_piastres', coalesce(sum(fee) FILTER (WHERE state = 'delivered'), 0)
    ) AS j
    FROM o GROUP BY w
  ),
  cur AS (SELECT * FROM o WHERE w = 'cur'),
  days AS (
    SELECT (v_today - n)::date AS day FROM generate_series(0, v_days - 1) n
  ),
  per_day AS (
    SELECT d.day, count(c.id) AS n
    FROM days d
    LEFT JOIN cur c ON (c.created_at AT TIME ZONE 'Africa/Cairo')::date = d.day
    GROUP BY d.day
  ),
  stage AS (
    SELECT
      avg(extract(epoch FROM (t_approved - created_at)) / 60) AS review,
      avg(extract(epoch FROM (t_accepted - t_approved)) / 60) AS to_accept,
      avg(extract(epoch FROM (t_at_source - t_accepted)) / 60) AS to_shop,
      avg(extract(epoch FROM (t_purchased - t_at_source)) / 60) AS buying,
      avg(extract(epoch FROM (t_delivered - t_purchased)) / 60) AS to_customer
    FROM cur WHERE state = 'delivered'
  ),
  not_done AS (
    SELECT CASE
             WHEN c.state IN ('unavailable', 'refused', 'failed') THEN c.state
             WHEN ce.actor_role = 'customer' AND ce.from_state = 'price_pending' THEN 'over_budget'
             WHEN ce.actor_role = 'customer' THEN 'customer_cancelled'
             ELSE 'office_cancelled'
           END AS reason
    FROM cur c
    LEFT JOIN LATERAL (
      SELECT e.actor_role, e.from_state FROM app.order_events e
      WHERE e.order_id = c.id AND e.to_state = 'cancelled' ORDER BY e.version DESC LIMIT 1
    ) ce ON true
    WHERE c.state IN ('cancelled', 'unavailable', 'refused', 'failed')
  )
  SELECT jsonb_build_object(
    'totals', coalesce((SELECT j FROM totals WHERE w = 'cur'), v_zero),
    'previous', coalesce((SELECT j FROM totals WHERE w = 'prev'), v_zero),
    'per_day', (SELECT jsonb_agg(jsonb_build_object('day', to_char(day, 'YYYY-MM-DD'), 'orders', n) ORDER BY day) FROM per_day),
    'stages', (
      SELECT jsonb_build_array(
        jsonb_build_object('stage', 'review', 'minutes', round(review::numeric, 1)),
        jsonb_build_object('stage', 'to_accept', 'minutes', round(to_accept::numeric, 1)),
        jsonb_build_object('stage', 'to_shop', 'minutes', round(to_shop::numeric, 1)),
        jsonb_build_object('stage', 'buying', 'minutes', round(buying::numeric, 1)),
        jsonb_build_object('stage', 'to_customer', 'minutes', round(to_customer::numeric, 1))
      ) FROM stage
    ),
    'dearer_ratio', (
      SELECT round(count(*) FILTER (WHERE quoted > budget)::numeric / nullif(count(*), 0), 3)
      FROM cur WHERE state = 'delivered'
    ),
    'by_hour', coalesce((
      SELECT jsonb_agg(jsonb_build_object('weekday', wd, 'hour', hr, 'orders', n) ORDER BY wd, hr)
      FROM (
        SELECT extract(dow FROM c.created_at AT TIME ZONE 'Africa/Cairo')::int AS wd,
               extract(hour FROM c.created_at AT TIME ZONE 'Africa/Cairo')::int AS hr,
               count(*) AS n
        FROM cur c GROUP BY 1, 2
      ) h
    ), '[]'::jsonb),
    'not_completed', coalesce((
      SELECT jsonb_agg(jsonb_build_object('reason', reason, 'orders', n) ORDER BY n DESC, reason)
      FROM (SELECT reason, count(*) AS n FROM not_done GROUP BY reason) r
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

-- Grants ---------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION api.admin_orders(text, text, text, timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_order_timeline(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_courier_stats(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_shops(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_update_shop(uuid, text, text, double precision, double precision, boolean, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_merge_shop(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION api.admin_numbers(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION api.admin_orders(text, text, text, timestamptz, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_order_timeline(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_courier_stats(text) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_shops(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_update_shop(uuid, text, text, double precision, double precision, boolean, boolean)
  TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_merge_shop(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION api.admin_numbers(text) TO authenticated;

-- 6 --------------------------------------------------------------------------------------------------------

-- The period reads filter on the city and a range of creation times.
CREATE INDEX ix_orders_city_created ON app.orders (city_id, created_at DESC);
CREATE INDEX ix_dispatch_offers_city_created ON app.dispatch_offers (city_id, created_at);
