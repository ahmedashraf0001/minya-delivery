-- Orders go straight to the nearest courier, the customer (or the courier, from a call or a WhatsApp chat) answers the
-- price before anything is bought, and paid cancels past the free one of the day become fines the courier collects.
-- Contract: docs/AUTO_DISPATCH.md.
--
-- 1. Settings, profiles.blocked, offers sent by the system, the new transition rows.
-- 2. Fines table and the paid-cancel helpers.
-- 3. app.apply_order_action: the one place an order changes after it is created. api.order_command and the system
--    functions below call it, so every guard lives once.
-- 4. api.order_command on top of it.
-- 5. api.create_order: blocked and unpaid-fine guards, and the automatic approval.
-- 6. Worker-only dispatch functions (service role).
-- 7. Reads and routes: order detail, courier current order, fines for the customer, the courier and the office,
--    blocking a customer, the dashboard timeline.
-- 8. allowed_actions: buying needs the current price approved.

-- 1 --------------------------------------------------------------------------------------------------------

ALTER TABLE app.settings
  ADD COLUMN auto_dispatch boolean NOT NULL DEFAULT true,
  ADD COLUMN dispatch_give_up_seconds int NOT NULL DEFAULT 600
    CONSTRAINT settings_dispatch_give_up_seconds_positive CHECK (dispatch_give_up_seconds > 0),
  ADD COLUMN free_paid_cancels_per_day int NOT NULL DEFAULT 1
    CONSTRAINT settings_free_paid_cancels_non_negative CHECK (free_paid_cancels_per_day >= 0);

ALTER TABLE app.profiles ADD COLUMN blocked boolean NOT NULL DEFAULT false;

-- An offer the system sends has no person behind it.
ALTER TABLE app.dispatch_offers ALTER COLUMN offered_by DROP NOT NULL;

INSERT INTO app.order_transitions (from_state, action, to_state, actor_role, reason_required) VALUES
  ('submitted',     'auto_approve',  'approved',      'system',   false),
  ('approved',      'offer',         'offered',       'system',   false),
  ('approved',      'give_up',       'unavailable',   'system',   true),
  ('price_pending', 'reject_price',  'cancelled',     'customer', false),
  ('price_pending', 'approve_price', 'price_pending', 'courier',  false),
  ('price_pending', 'reject_price',  'cancelled',     'courier',  false);

-- 2 --------------------------------------------------------------------------------------------------------

CREATE TABLE app.customer_fines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  customer_id uuid NOT NULL REFERENCES app.profiles(id),
  order_id uuid NOT NULL REFERENCES app.orders(id) ON DELETE CASCADE,
  amount_piastres bigint NOT NULL
    CONSTRAINT customer_fines_amount_positive CHECK (amount_piastres > 0),
  status text NOT NULL DEFAULT 'due'
    CONSTRAINT customer_fines_status_valid CHECK (status IN ('due', 'paid', 'forgiven')),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  settled_by uuid REFERENCES app.profiles(id),
  settled_role text
    CONSTRAINT customer_fines_settled_role_valid CHECK (settled_role IS NULL OR settled_role IN ('courier', 'admin')),
  CONSTRAINT customer_fines_one_per_order UNIQUE (order_id),
  CONSTRAINT customer_fines_settled_when_not_due CHECK ((status = 'due') = (settled_at IS NULL))
);

CREATE INDEX ix_customer_fines_city_id ON app.customer_fines (city_id, created_at);
CREATE INDEX ix_customer_fines_customer_id ON app.customer_fines (customer_id);
CREATE INDEX ix_customer_fines_settled_by ON app.customer_fines (settled_by);

-- Read and written only through the functions below.
ALTER TABLE app.customer_fines ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.customer_fines FORCE ROW LEVEL SECURITY;

-- How many paid cancels the customer made today, Cairo time: their own cancel at the shop or with a price, and every
-- refused price, whoever recorded it.
CREATE FUNCTION app.paid_cancels_today(p_customer_id uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*)::int
  FROM app.orders o
  JOIN app.order_events e ON e.order_id = o.id
  WHERE o.customer_id = p_customer_id
    AND e.created_at >= app.cairo_day_start(0)
    AND (
      e.action = 'reject_price'
      OR (e.action = 'cancel' AND e.actor_role = 'customer' AND e.from_state IN ('at_source', 'price_pending'))
    );
$$;

-- True when a cancel or a refused price on this order now would make a fine.
CREATE FUNCTION app.cancel_costs_fee(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT o.state IN ('at_source', 'price_pending')
      AND o.delivery_fee_piastres > 0
      AND app.paid_cancels_today(o.customer_id) >= s.free_paid_cancels_per_day
    FROM app.orders o
    JOIN app.settings s ON s.city_id = o.city_id
    WHERE o.id = p_order_id
  ), false);
$$;

-- The order's fine for its customer, its courier or an admin of its city; null for anyone else or without a fine.
CREATE FUNCTION app.order_fine_json(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('amount_piastres', f.amount_piastres, 'status', f.status)
  FROM app.customer_fines f
  JOIN app.orders o ON o.id = f.order_id
  WHERE f.order_id = p_order_id
    AND (
      o.customer_id = auth.uid()
      OR o.courier_id = auth.uid()
      OR (
        app.current_user_role() = 'admin'
        AND (app.current_user_city_id() IS NULL OR app.current_user_city_id() = o.city_id)
      )
    );
$$;

-- One fine as the office lists it.
CREATE FUNCTION app.fine_json(p_fine_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', f.id,
    'order_id', f.order_id,
    'customer_id', f.customer_id,
    'customer_name', cust.name,
    'customer_phone', cust.phone,
    'customer_blocked', cust.blocked,
    'courier_name', cour.name,
    'amount_piastres', f.amount_piastres,
    'status', f.status,
    'created_at', app.iso_utc(f.created_at),
    'settled_at', app.iso_utc(f.settled_at),
    'settled_role', f.settled_role
  )
  FROM app.customer_fines f
  JOIN app.orders o ON o.id = f.order_id
  JOIN app.profiles cust ON cust.id = f.customer_id
  LEFT JOIN app.profiles cour ON cour.id = o.courier_id
  WHERE f.id = p_fine_id;
$$;

-- An order goes the automatic way when the system approved it and its city still dispatches by itself.
CREATE FUNCTION app.order_is_auto(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.orders o
    JOIN app.settings s ON s.city_id = o.city_id
    WHERE o.id = p_order_id
      AND s.auto_dispatch
      AND EXISTS (SELECT 1 FROM app.order_events e WHERE e.order_id = o.id AND e.action = 'auto_approve')
  );
$$;

-- When the search for a courier last started: the approval, or a reassignment. A declined or expired offer does not
-- restart the clock.
CREATE FUNCTION app.order_approved_at(p_order_id uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT max(e.created_at)
  FROM app.order_events e
  WHERE e.order_id = p_order_id
    AND e.to_state = 'approved'
    AND e.from_state <> 'offered';
$$;

-- The system reason of the order's latest change (no_courier or price_refused), or null.
-- Free text written by the office, a courier or the customer is never handed to the other side.
CREATE FUNCTION app.order_last_reason(p_order_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN e.reason IN ('no_courier', 'price_refused') THEN e.reason END
  FROM app.order_events e
  WHERE e.order_id = p_order_id
  ORDER BY e.version DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.order_last_reason(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.paid_cancels_today(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.cancel_costs_fee(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.order_fine_json(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.order_fine_json(uuid) TO authenticated;
REVOKE ALL ON FUNCTION app.fine_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.order_is_auto(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.order_approved_at(uuid) FROM PUBLIC, anon, authenticated;

-- 3 --------------------------------------------------------------------------------------------------------

-- Moves one order by one action for one actor: transition table, payload, guards, the change, its event, its outbox
-- row, and a fine when the action is a paid cancel. The caller has already decided who may act on the order and
-- checked the version. Actor 'system' has no id.
CREATE FUNCTION app.apply_order_action(
  p_order_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_action text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order app.orders%ROWTYPE;
  v_transition app.order_transitions%ROWTYPE;
  v_payload jsonb := COALESCE(p_payload, '{}'::jsonb);
  v_allowed_keys text[];
  v_key text;
  v_reason text;
  v_raw_text text;
  v_courier_id_text text;
  v_target_courier_id uuid;
  v_courier app.couriers%ROWTYPE;
  v_offer app.dispatch_offers%ROWTYPE;
  v_timeout_seconds int;
  v_order_limit bigint;
  v_prev_courier_id uuid;
  v_new_courier_id uuid;
  v_new_budget bigint;
  v_new_delivery_fee bigint;
  v_new_quoted_price bigint;
  v_new_approved_price bigint;
  v_new_needs_clarification boolean;
  v_new_question text;
  v_new_answer text;
  v_new_amount_due bigint;
  v_new_collected bigint;
  v_att_path text;
  v_fine_piastres bigint;
  v_free_per_day int;
  v_event_id uuid;
BEGIN
  IF jsonb_typeof(v_payload) <> 'object' THEN
    RAISE EXCEPTION 'invalid_payload:payload' USING ERRCODE = 'PT400';
  END IF;

  SELECT * INTO v_order FROM app.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  SELECT * INTO v_transition
  FROM app.order_transitions
  WHERE from_state = v_order.state
    AND action = p_action
    AND actor_role = p_actor_role;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  v_allowed_keys := CASE p_action
    WHEN 'start_review'         THEN ARRAY[]::text[]
    WHEN 'approve'              THEN ARRAY['budget_piastres', 'delivery_fee_piastres']::text[]
    WHEN 'auto_approve'         THEN ARRAY[]::text[]
    WHEN 'mark_unavailable'     THEN ARRAY['reason']::text[]
    WHEN 'give_up'              THEN ARRAY['reason']::text[]
    WHEN 'offer'                THEN ARRAY['courier_id']::text[]
    WHEN 'accept_offer'         THEN ARRAY[]::text[]
    WHEN 'decline_offer'        THEN ARRAY['reason']::text[]
    WHEN 'arrive_at_source'     THEN ARRAY[]::text[]
    WHEN 'reassign'             THEN ARRAY['reason']::text[]
    WHEN 'enter_price'          THEN ARRAY['quoted_price_piastres', 'price_attachment_path']::text[]
    WHEN 'mark_purchased'       THEN ARRAY['receipt_attachment_path']::text[]
    WHEN 'start_delivery'       THEN ARRAY[]::text[]
    WHEN 'arrive_at_customer'   THEN ARRAY[]::text[]
    WHEN 'mark_delivered'       THEN ARRAY['collected_piastres']::text[]
    WHEN 'mark_refused'         THEN ARRAY['reason']::text[]
    WHEN 'mark_failed'          THEN ARRAY['reason']::text[]
    WHEN 'cancel'               THEN ARRAY['reason']::text[]
    WHEN 'ask_clarification'    THEN ARRAY['question']::text[]
    WHEN 'answer_clarification' THEN ARRAY['answer']::text[]
    WHEN 'approve_price'        THEN ARRAY['by']::text[]
    WHEN 'reject_price'         THEN ARRAY['by']::text[]
    ELSE ARRAY[]::text[]
  END;

  FOR v_key IN SELECT jsonb_object_keys(v_payload) LOOP
    IF NOT (v_key = ANY(v_allowed_keys)) THEN
      RAISE EXCEPTION 'invalid_payload:%', v_key USING ERRCODE = 'PT400';
    END IF;
  END LOOP;

  -- The customer answers the price in the app; the courier records an answer given on a call or on WhatsApp and
  -- says which.
  IF p_action IN ('approve_price', 'reject_price') THEN
    IF p_actor_role = 'courier' THEN
      IF NOT (v_payload ? 'by') OR app.jsonb_extract_text(v_payload, 'by') NOT IN ('phone', 'whatsapp') THEN
        RAISE EXCEPTION 'invalid_payload:by' USING ERRCODE = 'PT400';
      END IF;
    ELSIF v_payload ? 'by' THEN
      RAISE EXCEPTION 'invalid_payload:by' USING ERRCODE = 'PT400';
    END IF;
  END IF;

  IF v_payload ? 'reason' THEN
    v_raw_text := app.jsonb_extract_text(v_payload, 'reason');
    IF length(v_raw_text) > 500 THEN
      RAISE EXCEPTION 'invalid_payload:reason' USING ERRCODE = 'PT400';
    END IF;
    v_reason := NULLIF(trim(v_raw_text), '');
  ELSE
    v_reason := NULL;
  END IF;

  IF v_transition.reason_required AND v_reason IS NULL THEN
    RAISE EXCEPTION 'guard_failed:reason_required' USING ERRCODE = 'PT422';
  END IF;

  -- Effective per-order limit read ONLY from settings_snapshot (never live app.settings)
  IF NOT (v_order.settings_snapshot ? 'effective_max_order_piastres')
     OR jsonb_typeof(v_order.settings_snapshot -> 'effective_max_order_piastres') <> 'number'
  THEN
    RAISE EXCEPTION 'guard_failed:order_limit_missing' USING ERRCODE = 'PT422';
  END IF;

  BEGIN
    v_order_limit := (v_order.settings_snapshot ->> 'effective_max_order_piastres')::bigint;
  EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN
    RAISE EXCEPTION 'guard_failed:order_limit_missing' USING ERRCODE = 'PT422';
  END;

  IF v_order_limit IS NULL OR v_order_limit <= 0 THEN
    RAISE EXCEPTION 'guard_failed:order_limit_missing' USING ERRCODE = 'PT422';
  END IF;

  v_prev_courier_id         := v_order.courier_id;
  v_new_courier_id          := v_order.courier_id;
  v_new_budget              := v_order.budget_piastres;
  v_new_delivery_fee        := v_order.delivery_fee_piastres;
  v_new_quoted_price        := v_order.quoted_price_piastres;
  v_new_approved_price      := v_order.approved_price_piastres;
  v_new_needs_clarification := v_order.needs_clarification;
  v_new_question            := v_order.question;
  v_new_answer              := v_order.answer;
  v_new_amount_due          := v_order.amount_due_piastres;
  v_new_collected           := v_order.collected_piastres;

  CASE p_action
    WHEN 'start_review' THEN
      NULL;

    WHEN 'ask_clarification' THEN
      v_raw_text := app.jsonb_extract_text(v_payload, 'question');
      IF length(v_raw_text) > 500 THEN
        RAISE EXCEPTION 'invalid_payload:question' USING ERRCODE = 'PT400';
      END IF;
      v_new_question := NULLIF(trim(v_raw_text), '');
      IF v_new_question IS NULL THEN
        RAISE EXCEPTION 'invalid_payload:question' USING ERRCODE = 'PT400';
      END IF;
      v_new_needs_clarification := true;
      v_new_answer := NULL;

    WHEN 'answer_clarification' THEN
      IF NOT v_order.needs_clarification THEN
        RAISE EXCEPTION 'guard_failed:no_clarification_open' USING ERRCODE = 'PT422';
      END IF;
      v_raw_text := app.jsonb_extract_text(v_payload, 'answer');
      IF length(v_raw_text) > 500 THEN
        RAISE EXCEPTION 'invalid_payload:answer' USING ERRCODE = 'PT400';
      END IF;
      v_new_answer := NULLIF(trim(v_raw_text), '');
      IF v_new_answer IS NULL THEN
        RAISE EXCEPTION 'invalid_payload:answer' USING ERRCODE = 'PT400';
      END IF;
      v_new_needs_clarification := false;

    WHEN 'approve' THEN
      IF v_order.needs_clarification THEN
        RAISE EXCEPTION 'guard_failed:clarification_open' USING ERRCODE = 'PT422';
      END IF;
      IF v_payload ? 'budget_piastres' THEN
        v_new_budget := app.jsonb_extract_bigint(v_payload, 'budget_piastres');
        IF v_new_budget <= 0 THEN
          RAISE EXCEPTION 'invalid_payload:budget_piastres' USING ERRCODE = 'PT400';
        END IF;
        IF v_new_budget > v_order_limit THEN
          RAISE EXCEPTION 'guard_failed:above_order_limit' USING ERRCODE = 'PT422';
        END IF;
      END IF;
      IF v_payload ? 'delivery_fee_piastres' THEN
        v_new_delivery_fee := app.jsonb_extract_bigint(v_payload, 'delivery_fee_piastres');
        IF v_new_delivery_fee < 0 OR v_new_delivery_fee > v_order_limit THEN
          RAISE EXCEPTION 'invalid_payload:delivery_fee_piastres' USING ERRCODE = 'PT400';
        END IF;
      END IF;

    WHEN 'auto_approve' THEN
      -- No office look: the courier may spend up to the customer's own limit; the fee is the zone fee from create.
      v_new_budget := v_order_limit;

    WHEN 'offer' THEN
      IF v_order.payment_method <> 'cash' THEN
        IF v_order.payment_state <> 'confirmed' THEN
          RAISE EXCEPTION 'guard_failed:payment_not_confirmed' USING ERRCODE = 'PT422';
        END IF;
        RAISE EXCEPTION 'guard_failed:prepaid_not_available' USING ERRCODE = 'PT422';
      END IF;

      v_courier_id_text := app.jsonb_extract_text(v_payload, 'courier_id');
      BEGIN
        v_target_courier_id := v_courier_id_text::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'invalid_payload:courier_id' USING ERRCODE = 'PT400';
      END;

      -- Lock order: order (already held) -> courier (serializes with api.end_shift and concurrent offers)
      SELECT * INTO v_courier
      FROM app.couriers c
      WHERE c.id = v_target_courier_id
      FOR UPDATE;

      IF NOT FOUND OR v_courier.city_id <> v_order.city_id OR NOT v_courier.active THEN
        RAISE EXCEPTION 'guard_failed:courier_inactive' USING ERRCODE = 'PT422';
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM app.shifts s
        WHERE s.courier_id = v_target_courier_id AND s.ended_at IS NULL
      ) THEN
        RAISE EXCEPTION 'guard_failed:courier_off_shift' USING ERRCODE = 'PT422';
      END IF;

      IF EXISTS (
        SELECT 1 FROM app.orders o2
        WHERE o2.courier_id = v_target_courier_id
          AND app.is_active_order_state(o2.state)
      ) THEN
        RAISE EXCEPTION 'guard_failed:courier_busy' USING ERRCODE = 'PT422';
      END IF;

      v_timeout_seconds := (v_order.settings_snapshot ->> 'offer_timeout_seconds')::int;

      BEGIN
        INSERT INTO app.dispatch_offers (city_id, order_id, courier_id, offered_by, status, expires_at)
        VALUES (
          v_order.city_id,
          v_order.id,
          v_target_courier_id,
          p_actor_id,
          'pending',
          now() + pg_catalog.make_interval(secs => v_timeout_seconds)
        );
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'guard_failed:courier_busy' USING ERRCODE = 'PT422';
      END;

      v_new_courier_id := v_target_courier_id;

    WHEN 'accept_offer' THEN
      SELECT * INTO v_offer
      FROM app.dispatch_offers dof
      WHERE dof.order_id = v_order.id
        AND dof.courier_id = p_actor_id
        AND dof.status = 'pending'
      FOR UPDATE;

      IF NOT FOUND OR v_offer.expires_at <= now() THEN
        RAISE EXCEPTION 'guard_failed:offer_expired' USING ERRCODE = 'PT422';
      END IF;

      UPDATE app.dispatch_offers
      SET status = 'accepted', responded_at = now()
      WHERE id = v_offer.id;

    WHEN 'decline_offer' THEN
      UPDATE app.dispatch_offers
      SET status = 'declined', responded_at = now()
      WHERE order_id = v_order.id
        AND courier_id = p_actor_id
        AND status = 'pending';

      v_new_courier_id := NULL;

    WHEN 'reassign' THEN
      v_new_courier_id := NULL;

    WHEN 'arrive_at_source' THEN
      NULL;

    WHEN 'enter_price' THEN
      v_new_quoted_price := app.jsonb_extract_bigint(v_payload, 'quoted_price_piastres');
      IF v_new_quoted_price <= 0 THEN
        RAISE EXCEPTION 'invalid_payload:quoted_price_piastres' USING ERRCODE = 'PT400';
      END IF;
      IF v_new_quoted_price > v_order_limit THEN
        RAISE EXCEPTION 'guard_failed:above_order_limit' USING ERRCODE = 'PT422';
      END IF;
      v_new_approved_price := NULL;

      IF v_payload ? 'price_attachment_path' THEN
        v_att_path := app.jsonb_extract_text(v_payload, 'price_attachment_path');
        IF NOT app.is_valid_attachment_path(v_order.id, v_att_path) THEN
          RAISE EXCEPTION 'invalid_payload:price_attachment_path' USING ERRCODE = 'PT400';
        END IF;
        INSERT INTO app.order_attachments (city_id, order_id, uploaded_by, storage_path, kind)
        VALUES (v_order.city_id, v_order.id, p_actor_id, v_att_path, 'price');
      END IF;

    WHEN 'approve_price' THEN
      IF v_order.quoted_price_piastres IS NULL THEN
        RAISE EXCEPTION 'guard_failed:price_missing' USING ERRCODE = 'PT422';
      END IF;
      -- Never overwrite budget_piastres; record the exact customer-approved quoted price.
      v_new_approved_price := v_order.quoted_price_piastres;

    WHEN 'reject_price' THEN
      IF v_order.quoted_price_piastres IS NULL THEN
        RAISE EXCEPTION 'guard_failed:price_missing' USING ERRCODE = 'PT422';
      END IF;
      v_reason := 'price_refused';

    WHEN 'mark_purchased' THEN
      -- Nothing is bought before the customer agreed to the current price, whatever the budget.
      IF v_order.quoted_price_piastres IS NULL
         OR v_order.approved_price_piastres IS DISTINCT FROM v_order.quoted_price_piastres
      THEN
        RAISE EXCEPTION 'guard_failed:price_not_approved' USING ERRCODE = 'PT422';
      END IF;

      IF v_payload ? 'receipt_attachment_path' THEN
        v_att_path := app.jsonb_extract_text(v_payload, 'receipt_attachment_path');
        IF NOT app.is_valid_attachment_path(v_order.id, v_att_path) THEN
          RAISE EXCEPTION 'invalid_payload:receipt_attachment_path' USING ERRCODE = 'PT400';
        END IF;
        INSERT INTO app.order_attachments (city_id, order_id, uploaded_by, storage_path, kind)
        VALUES (v_order.city_id, v_order.id, p_actor_id, v_att_path, 'receipt');
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM app.order_attachments oa
        WHERE oa.order_id = v_order.id AND oa.kind = 'receipt'
      ) THEN
        RAISE EXCEPTION 'guard_failed:receipt_required' USING ERRCODE = 'PT422';
      END IF;

      IF v_order.payment_method <> 'cash' THEN
        RAISE EXCEPTION 'guard_failed:prepaid_not_available' USING ERRCODE = 'PT422';
      END IF;

      v_new_amount_due := v_order.quoted_price_piastres + v_order.delivery_fee_piastres;

    WHEN 'start_delivery' THEN
      NULL;

    WHEN 'arrive_at_customer' THEN
      NULL;

    WHEN 'mark_delivered' THEN
      v_new_collected := app.jsonb_extract_bigint(v_payload, 'collected_piastres');
      IF v_new_collected < 0 THEN
        RAISE EXCEPTION 'invalid_payload:collected_piastres' USING ERRCODE = 'PT400';
      END IF;
      IF v_order.amount_due_piastres IS NULL OR v_new_collected <> v_order.amount_due_piastres THEN
        RAISE EXCEPTION 'guard_failed:collected_amount_mismatch' USING ERRCODE = 'PT422';
      END IF;

    WHEN 'cancel' THEN
      IF v_order.state = 'offered' THEN
        UPDATE app.dispatch_offers
        SET status = 'cancelled', responded_at = now()
        WHERE order_id = v_order.id AND status = 'pending';
        v_new_courier_id := NULL;
      END IF;

    WHEN 'mark_unavailable' THEN
      NULL;

    WHEN 'give_up' THEN
      NULL;

    WHEN 'mark_refused' THEN
      NULL;

    WHEN 'mark_failed' THEN
      NULL;

    ELSE
      RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END CASE;

  -- A paid cancel past the free ones of the day costs the delivery fee. Counted before this event is written.
  IF p_action = 'reject_price'
     OR (p_action = 'cancel' AND p_actor_role = 'customer' AND v_order.state IN ('at_source', 'price_pending'))
  THEN
    SELECT s.free_paid_cancels_per_day INTO v_free_per_day
    FROM app.settings s
    WHERE s.city_id = v_order.city_id;

    IF v_order.delivery_fee_piastres > 0
       AND app.paid_cancels_today(v_order.customer_id) >= COALESCE(v_free_per_day, 0)
    THEN
      v_fine_piastres := v_order.delivery_fee_piastres;
    END IF;
  END IF;

  BEGIN
    UPDATE app.orders
    SET
      state = v_transition.to_state,
      version = v_order.version + 1,
      courier_id = v_new_courier_id,
      budget_piastres = v_new_budget,
      delivery_fee_piastres = v_new_delivery_fee,
      quoted_price_piastres = v_new_quoted_price,
      approved_price_piastres = v_new_approved_price,
      needs_clarification = v_new_needs_clarification,
      question = v_new_question,
      answer = v_new_answer,
      amount_due_piastres = v_new_amount_due,
      collected_piastres = v_new_collected,
      updated_at = now()
    WHERE id = v_order.id
    RETURNING * INTO v_order;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'guard_failed:courier_busy' USING ERRCODE = 'PT422';
  END;

  INSERT INTO app.order_events (
    city_id, order_id, version, action, from_state, to_state,
    actor_id, actor_role, reason, payload
  )
  VALUES (
    v_order.city_id, v_order.id, v_order.version, v_transition.action,
    v_transition.from_state, v_transition.to_state,
    p_actor_id, p_actor_role, v_reason, v_payload
  )
  RETURNING id INTO v_event_id;

  IF v_fine_piastres IS NOT NULL THEN
    INSERT INTO app.customer_fines (city_id, customer_id, order_id, amount_piastres)
    VALUES (v_order.city_id, v_order.customer_id, v_order.id, v_fine_piastres);
  END IF;

  INSERT INTO app.outbox (city_id, order_id, event_id, topic, payload)
  VALUES (
    v_order.city_id, v_order.id, v_event_id, 'order.changed',
    jsonb_build_object(
      'event_id', v_event_id,
      'order_id', v_order.id,
      'city_id', v_order.city_id,
      'action', v_transition.action,
      'from_state', v_transition.from_state,
      'to_state', v_transition.to_state,
      'version', v_order.version,
      'actor_id', p_actor_id,
      'actor_role', p_actor_role,
      'customer_id', v_order.customer_id,
      'courier_id', v_order.courier_id,
      'previous_courier_id', CASE
        WHEN v_order.courier_id IS DISTINCT FROM v_prev_courier_id THEN v_prev_courier_id
        ELSE NULL
      END,
      'fine_piastres', v_fine_piastres
    )
  );

  RETURN jsonb_build_object(
    'id', v_order.id,
    'city_id', v_order.city_id,
    'state', v_order.state,
    'version', v_order.version,
    'courier_id', v_order.courier_id,
    'budget_piastres', v_order.budget_piastres,
    'delivery_fee_piastres', v_order.delivery_fee_piastres,
    'quoted_price_piastres', v_order.quoted_price_piastres,
    'approved_price_piastres', v_order.approved_price_piastres,
    'needs_clarification', v_order.needs_clarification,
    'amount_due_piastres', v_order.amount_due_piastres,
    'collected_piastres', v_order.collected_piastres,
    'fine', CASE WHEN v_fine_piastres IS NULL THEN NULL
                 ELSE jsonb_build_object('amount_piastres', v_fine_piastres, 'status', 'due') END,
    'event_id', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION app.apply_order_action(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- 4 --------------------------------------------------------------------------------------------------------

-- A person's command: who they are, idempotency and the version, then the shared action above.
CREATE OR REPLACE FUNCTION api.order_command(
  p_order_id uuid,
  p_action text,
  p_expected_version int,
  p_idempotency_key uuid,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_order app.orders%ROWTYPE;
  v_payload jsonb;
  v_req_hash text;
  v_existing app.idempotency_keys%ROWTYPE;
  v_response jsonb;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:idempotency_key' USING ERRCODE = 'PT400';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:order_id' USING ERRCODE = 'PT400';
  END IF;
  IF p_action IS NULL OR length(trim(p_action)) = 0 THEN
    RAISE EXCEPTION 'invalid_payload:action' USING ERRCODE = 'PT400';
  END IF;
  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'invalid_payload:expected_version' USING ERRCODE = 'PT400';
  END IF;

  v_payload := COALESCE(p_payload, '{}'::jsonb);
  IF jsonb_typeof(v_payload) <> 'object' THEN
    RAISE EXCEPTION 'invalid_payload:payload' USING ERRCODE = 'PT400';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  -- Serialize same (user, key) first, then lock order row (lock order: order -> offer -> courier -> shift)
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_uid::text || ':' || p_idempotency_key::text, 0)
  );

  SELECT * INTO v_order
  FROM app.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  -- Ownership / visibility check before leaking version or state
  IF NOT (
    (v_profile.role = 'customer' AND v_order.customer_id = v_uid)
    OR (
      v_profile.role = 'courier'
      AND v_order.courier_id = v_uid
      AND app.is_active_order_state(v_order.state)
    )
    OR (v_profile.role = 'admin' AND (v_profile.city_id IS NULL OR v_profile.city_id = v_order.city_id))
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  v_req_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        jsonb_build_object(
          'cmd', 'order_command',
          'order_id', p_order_id,
          'action', p_action,
          'expected_version', p_expected_version,
          'payload', v_payload
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  SELECT * INTO v_existing
  FROM app.idempotency_keys
  WHERE user_id = v_uid AND key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_hash = v_req_hash THEN
      RETURN v_existing.response;
    END IF;
    RAISE EXCEPTION 'idempotency_mismatch' USING ERRCODE = 'P0409';
  END IF;

  IF v_order.version <> p_expected_version THEN
    RAISE EXCEPTION 'version_conflict'
      USING ERRCODE = 'PT409',
            DETAIL = jsonb_build_object(
              'current_version', v_order.version,
              'current_state', v_order.state
            )::text;
  END IF;

  v_response := app.apply_order_action(p_order_id, v_uid, v_profile.role, p_action, v_payload);

  INSERT INTO app.idempotency_keys (user_id, key, action, order_id, request_hash, response)
  VALUES (v_uid, p_idempotency_key, p_action, p_order_id, v_req_hash, v_response);

  RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION api.order_command(uuid, text, int, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.order_command(uuid, text, int, uuid, jsonb) TO authenticated;

-- 5 --------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION api.create_order(
  p_idempotency_key uuid,
  p_city_id uuid,
  p_address_id uuid,
  p_request_text text,
  p_budget_piastres bigint,
  p_payment_method text,
  p_purchase_place_text text DEFAULT NULL,
  p_purchase_lng double precision DEFAULT NULL,
  p_purchase_lat double precision DEFAULT NULL,
  p_request_attachment_paths text[] DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_transition app.order_transitions%ROWTYPE;
  v_customer_id uuid;
  v_order_id uuid;
  v_phone_confirmed_at timestamptz;
  v_address app.addresses%ROWTYPE;
  v_zone_id uuid;
  v_zone_name text;
  v_zone_fee bigint;
  v_settings app.settings%ROWTYPE;
  v_has_delivered boolean;
  v_effective_max_piastres bigint;
  v_purchase_point extensions.geometry(Point, 4326);
  v_snapshot jsonb;
  v_order app.orders%ROWTYPE;
  v_event_id uuid;
  v_auto jsonb;
  v_response jsonb;
  v_req_hash text;
  v_existing app.idempotency_keys%ROWTYPE;
  v_path text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:idempotency_key' USING ERRCODE = 'PT400';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  -- Serialize concurrent calls with the same (user, idempotency_key)
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_uid::text || ':' || p_idempotency_key::text, 0)
  );

  -- Canonical hash of all arguments for idempotency_mismatch detection
  v_req_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        jsonb_build_object(
          'cmd', 'create_order',
          'city_id', p_city_id,
          'address_id', p_address_id,
          'request_text', p_request_text,
          'budget_piastres', p_budget_piastres,
          'payment_method', p_payment_method,
          'purchase_place_text', p_purchase_place_text,
          'purchase_lng', p_purchase_lng,
          'purchase_lat', p_purchase_lat,
          'request_attachment_paths', p_request_attachment_paths,
          'customer_id', p_customer_id
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  SELECT * INTO v_existing
  FROM app.idempotency_keys
  WHERE user_id = v_uid AND key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.request_hash = v_req_hash THEN
      RETURN v_existing.response;
    END IF;
    RAISE EXCEPTION 'idempotency_mismatch' USING ERRCODE = 'P0409';
  END IF;

  -- Check transition table for (new -> submitted)
  SELECT * INTO v_transition
  FROM app.order_transitions
  WHERE from_state = 'new'
    AND action = 'create_order'
    AND actor_role = v_profile.role;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  -- Determine and verify target customer
  IF v_profile.role = 'customer' THEN
    IF p_customer_id IS NOT NULL AND p_customer_id <> v_uid THEN
      RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
    END IF;
    v_customer_id := v_uid;

    SELECT u.phone_confirmed_at INTO v_phone_confirmed_at
    FROM auth.users u
    WHERE u.id = v_customer_id;

    IF v_phone_confirmed_at IS NULL
       OR v_profile.phone IS NULL
       OR length(trim(v_profile.phone)) = 0
    THEN
      RAISE EXCEPTION 'guard_failed:phone_not_verified' USING ERRCODE = 'PT422';
    END IF;
  ELSIF v_profile.role = 'admin' THEN
    IF p_customer_id IS NULL THEN
      RAISE EXCEPTION 'invalid_payload:customer_id' USING ERRCODE = 'PT400';
    END IF;
    IF v_profile.city_id IS NOT NULL AND v_profile.city_id <> p_city_id THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM app.profiles p WHERE p.id = p_customer_id AND p.role = 'customer'
    ) THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;
    v_customer_id := p_customer_id;
  END IF;

  -- A customer the office blocked gets no new order, whoever places it. A fine still due does not block by itself:
  -- the office decides what to do with that customer.
  IF EXISTS (SELECT 1 FROM app.profiles p WHERE p.id = v_customer_id AND p.blocked) THEN
    RAISE EXCEPTION 'guard_failed:blocked' USING ERRCODE = 'PT422';
  END IF;

  -- Validate typed arguments
  IF p_city_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM app.cities c WHERE c.id = p_city_id AND c.active = true
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  IF p_request_text IS NULL OR length(trim(p_request_text)) = 0 OR length(p_request_text) > 1000 THEN
    RAISE EXCEPTION 'invalid_payload:request_text' USING ERRCODE = 'PT400';
  END IF;

  IF p_purchase_place_text IS NOT NULL AND length(p_purchase_place_text) > 300 THEN
    RAISE EXCEPTION 'invalid_payload:purchase_place_text' USING ERRCODE = 'PT400';
  END IF;

  IF p_request_attachment_paths IS NOT NULL THEN
    IF v_profile.role = 'customer' AND COALESCE(cardinality(p_request_attachment_paths), 0) > 3 THEN
      RAISE EXCEPTION 'invalid_payload:request_attachment_paths' USING ERRCODE = 'PT400';
    ELSIF COALESCE(cardinality(p_request_attachment_paths), 0) > 10 THEN
      RAISE EXCEPTION 'invalid_payload:request_attachment_paths' USING ERRCODE = 'PT400';
    END IF;
  END IF;

  IF p_budget_piastres IS NULL OR p_budget_piastres <= 0 THEN
    RAISE EXCEPTION 'invalid_payload:budget_piastres' USING ERRCODE = 'PT400';
  END IF;

  IF p_payment_method IS NULL OR p_payment_method NOT IN ('cash', 'vodafone_cash', 'instapay') THEN
    RAISE EXCEPTION 'invalid_payload:payment_method' USING ERRCODE = 'PT400';
  END IF;

  IF (p_purchase_lng IS NULL) <> (p_purchase_lat IS NULL) THEN
    RAISE EXCEPTION 'invalid_payload:purchase_point' USING ERRCODE = 'PT400';
  END IF;

  IF p_purchase_lng IS NOT NULL THEN
    IF p_purchase_lng < -180 OR p_purchase_lng > 180 OR p_purchase_lat < -90 OR p_purchase_lat > 90 THEN
      RAISE EXCEPTION 'invalid_payload:purchase_point' USING ERRCODE = 'PT400';
    END IF;
    v_purchase_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_purchase_lng, p_purchase_lat), 4326);
  END IF;

  -- Address must exist, belong to customer, and be in the requested city
  SELECT * INTO v_address
  FROM app.addresses a
  WHERE a.id = p_address_id
    AND a.customer_id = v_customer_id
    AND a.city_id = p_city_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  SELECT * INTO v_settings
  FROM app.settings s
  WHERE s.city_id = p_city_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  IF NOT (p_payment_method = ANY(v_settings.enabled_payment_methods)) THEN
    RAISE EXCEPTION 'guard_failed:payment_method_disabled' USING ERRCODE = 'PT422';
  END IF;

  IF p_budget_piastres > v_settings.max_order_piastres THEN
    RAISE EXCEPTION 'guard_failed:budget_exceeds_max' USING ERRCODE = 'PT422';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM app.orders o
    WHERE o.customer_id = v_customer_id
      AND o.state = 'delivered'
  ) INTO v_has_delivered;

  IF NOT v_has_delivered AND p_budget_piastres > v_settings.first_order_max_piastres THEN
    RAISE EXCEPTION 'guard_failed:budget_exceeds_first_order_max' USING ERRCODE = 'PT422';
  END IF;

  v_effective_max_piastres := CASE
    WHEN v_has_delivered THEN v_settings.max_order_piastres
    ELSE v_settings.first_order_max_piastres
  END;

  SELECT z.id, z.name, z.delivery_fee_piastres
  INTO v_zone_id, v_zone_name, v_zone_fee
  FROM app.find_active_zone(p_city_id, v_address.point) z;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'guard_failed:outside_zone' USING ERRCODE = 'PT422';
  END IF;

  v_snapshot := jsonb_build_object(
    'effective_max_order_piastres', v_effective_max_piastres,
    'max_order_piastres', v_settings.max_order_piastres,
    'first_order_max_piastres', v_settings.first_order_max_piastres,
    'offer_timeout_seconds', v_settings.offer_timeout_seconds,
    'enabled_payment_methods', v_settings.enabled_payment_methods,
    'delivery_fee_piastres', v_zone_fee
  );

  v_order_id := extensions.uuid_generate_v5(v_uid, p_idempotency_key::text);

  BEGIN
    INSERT INTO app.orders (
      id, city_id, state, version, customer_id, address_id, zone_id,
      request_text, purchase_place_text, purchase_point,
      budget_piastres, delivery_fee_piastres, payment_method,
      payment_state, settings_snapshot
    )
    VALUES (
      v_order_id,
      p_city_id, v_transition.to_state, 1, v_customer_id, v_address.id, v_zone_id,
      trim(p_request_text), NULLIF(trim(COALESCE(p_purchase_place_text, '')), ''), v_purchase_point,
      p_budget_piastres, v_zone_fee, p_payment_method,
      'unpaid', v_snapshot
    )
    RETURNING * INTO v_order;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'idempotency_mismatch' USING ERRCODE = 'P0409';
  END;

  IF p_request_attachment_paths IS NOT NULL THEN
    FOREACH v_path IN ARRAY p_request_attachment_paths LOOP
      IF NOT app.is_valid_attachment_path(v_order.id, v_path) THEN
        RAISE EXCEPTION 'invalid_payload:request_attachment_paths' USING ERRCODE = 'PT400';
      END IF;
      INSERT INTO app.order_attachments (city_id, order_id, uploaded_by, storage_path, kind)
      VALUES (p_city_id, v_order.id, v_uid, v_path, 'request');
    END LOOP;
  END IF;

  INSERT INTO app.order_events (
    city_id, order_id, version, action, from_state, to_state,
    actor_id, actor_role, payload
  )
  VALUES (
    v_order.city_id, v_order.id, v_order.version, v_transition.action,
    v_transition.from_state, v_transition.to_state,
    v_uid, v_profile.role,
    jsonb_build_object(
      'budget_piastres', v_order.budget_piastres,
      'delivery_fee_piastres', v_order.delivery_fee_piastres,
      'payment_method', v_order.payment_method,
      'zone_id', v_order.zone_id
    )
  )
  RETURNING id INTO v_event_id;

  INSERT INTO app.outbox (city_id, order_id, event_id, topic, payload)
  VALUES (
    v_order.city_id, v_order.id, v_event_id, 'order.changed',
    jsonb_build_object(
      'event_id', v_event_id,
      'order_id', v_order.id,
      'city_id', v_order.city_id,
      'action', v_transition.action,
      'from_state', v_transition.from_state,
      'to_state', v_transition.to_state,
      'version', v_order.version,
      'actor_id', v_uid,
      'actor_role', v_profile.role,
      'customer_id', v_order.customer_id,
      'courier_id', v_order.courier_id
    )
  );

  -- A customer's own order in a city that dispatches by itself skips the office, in the same transaction.
  IF v_profile.role = 'customer' AND v_settings.auto_dispatch THEN
    v_auto := app.apply_order_action(v_order.id, NULL, 'system', 'auto_approve', '{}'::jsonb);
    v_event_id := (v_auto ->> 'event_id')::uuid;
    SELECT * INTO v_order FROM app.orders o WHERE o.id = v_order.id;
  END IF;

  v_response := jsonb_build_object(
    'id', v_order.id,
    'city_id', v_order.city_id,
    'state', v_order.state,
    'version', v_order.version,
    'zone_id', v_order.zone_id,
    'budget_piastres', v_order.budget_piastres,
    'delivery_fee_piastres', v_order.delivery_fee_piastres,
    'payment_method', v_order.payment_method,
    'payment_state', v_order.payment_state,
    'event_id', v_event_id
  );

  INSERT INTO app.idempotency_keys (user_id, key, action, order_id, request_hash, response)
  VALUES (v_uid, p_idempotency_key, 'create_order', v_order.id, v_req_hash, v_response);

  DELETE FROM app.pending_order_uploads
  WHERE order_id = v_order.id;

  RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION api.create_order(uuid, uuid, uuid, text, bigint, text, text, double precision, double precision, text[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.create_order(uuid, uuid, uuid, text, bigint, text, text, double precision, double precision, text[], uuid) TO authenticated;

-- 6 --------------------------------------------------------------------------------------------------------

-- What the dispatcher needs for one order: its state, whether it goes the automatic way, when the search started,
-- where the courier picks it up (the shop, else the door), and the free couriers of its city with whether each
-- already declined or let an offer for it expire. A free courier is active, on shift, without an open offer and
-- without an open order. Null for an unknown order.
CREATE FUNCTION app.dispatch_candidates(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'order_id', o.id,
    'city_id', o.city_id,
    'state', o.state,
    'auto', app.order_is_auto(o.id),
    'approved_at', app.iso_utc(app.order_approved_at(o.id)),
    'give_up_seconds', s.dispatch_give_up_seconds,
    'pick', jsonb_build_object(
      'lat', extensions.ST_Y(COALESCE(o.purchase_point, a.point)),
      'lng', extensions.ST_X(COALESCE(o.purchase_point, a.point))
    ),
    'couriers', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'courier_id', c.id,
          'tried', EXISTS (
            SELECT 1 FROM app.dispatch_offers d
            WHERE d.order_id = o.id AND d.courier_id = c.id AND d.status IN ('declined', 'expired')
          )
        )
        ORDER BY c.id
      )
      FROM app.couriers c
      WHERE c.city_id = o.city_id
        AND c.active
        AND EXISTS (SELECT 1 FROM app.shifts sh WHERE sh.courier_id = c.id AND sh.ended_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM app.dispatch_offers d WHERE d.courier_id = c.id AND d.status = 'pending')
        AND NOT EXISTS (
          SELECT 1 FROM app.orders o2 WHERE o2.courier_id = c.id AND app.is_active_order_state(o2.state)
        )
        -- A courier who just declined this order (or let it expire) rests a minute before it comes back to them.
        AND NOT EXISTS (
          SELECT 1 FROM app.dispatch_offers d
          WHERE d.order_id = o.id AND d.courier_id = c.id AND d.status IN ('declined', 'expired')
            AND COALESCE(d.responded_at, d.expires_at) > now() - interval '60 seconds'
        )
    ), '[]'::jsonb)
  )
  FROM app.orders o
  JOIN app.settings s ON s.city_id = o.city_id
  JOIN app.addresses a ON a.id = o.address_id
  WHERE o.id = p_order_id;
$$;

-- Offers an automatic order to one courier, with the same guards as the office's offer (courier_busy and the rest).
CREATE FUNCTION app.system_offer(p_order_id uuid, p_courier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order app.orders%ROWTYPE;
BEGIN
  IF p_order_id IS NULL OR p_courier_id IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:order_id' USING ERRCODE = 'PT400';
  END IF;
  SELECT * INTO v_order FROM app.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  IF v_order.state <> 'approved' THEN
    RAISE EXCEPTION 'guard_failed:not_approved' USING ERRCODE = 'PT422';
  END IF;
  IF NOT app.order_is_auto(p_order_id) THEN
    RAISE EXCEPTION 'guard_failed:not_auto' USING ERRCODE = 'PT422';
  END IF;
  RETURN app.apply_order_action(
    p_order_id, NULL, 'system', 'offer', jsonb_build_object('courier_id', p_courier_id::text)
  );
END;
$$;

-- Ends the search for an automatic order nobody took in time: unavailable, reason no_courier. False when the order
-- is not waiting or its time is not up.
CREATE FUNCTION app.system_give_up(p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order app.orders%ROWTYPE;
  v_seconds int;
BEGIN
  SELECT * INTO v_order FROM app.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.state <> 'approved' OR NOT app.order_is_auto(p_order_id) THEN
    RETURN false;
  END IF;
  SELECT s.dispatch_give_up_seconds INTO v_seconds FROM app.settings s WHERE s.city_id = v_order.city_id;
  IF app.order_approved_at(p_order_id) > now() - pg_catalog.make_interval(secs => v_seconds) THEN
    RETURN false;
  END IF;
  PERFORM app.apply_order_action(p_order_id, NULL, 'system', 'give_up', '{"reason":"no_courier"}'::jsonb);
  RETURN true;
END;
$$;

-- Automatic orders waiting for a courier, so the minute job can hand them back to their city's hub after a restart.
CREATE FUNCTION app.pending_auto_orders()
RETURNS TABLE (order_id uuid, city_id uuid, approved_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.id, o.city_id, app.order_approved_at(o.id)
  FROM app.orders o
  JOIN app.settings s ON s.city_id = o.city_id
  WHERE o.state = 'approved'
    AND s.auto_dispatch
    AND EXISTS (SELECT 1 FROM app.order_events e WHERE e.order_id = o.id AND e.action = 'auto_approve')
    AND NOT EXISTS (SELECT 1 FROM app.dispatch_offers d WHERE d.order_id = o.id AND d.status = 'pending')
  ORDER BY o.created_at, o.id;
$$;

REVOKE ALL ON FUNCTION app.dispatch_candidates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.dispatch_candidates(uuid) TO service_role;
REVOKE ALL ON FUNCTION app.system_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.system_offer(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION app.system_give_up(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.system_give_up(uuid) TO service_role;
REVOKE ALL ON FUNCTION app.pending_auto_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.pending_auto_orders() TO service_role;

-- The Worker reaches the database through the api schema only; these wrappers are for the service role alone.
CREATE FUNCTION api.dispatch_candidates(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.dispatch_candidates(p_order_id);
$$;

CREATE FUNCTION api.system_offer(p_order_id uuid, p_courier_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.system_offer(p_order_id, p_courier_id);
$$;

CREATE FUNCTION api.system_give_up(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.system_give_up(p_order_id);
$$;

CREATE FUNCTION api.pending_auto_orders()
RETURNS TABLE (order_id uuid, city_id uuid, approved_at timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.order_id, p.city_id, p.approved_at FROM app.pending_auto_orders() p;
$$;

REVOKE ALL ON FUNCTION api.dispatch_candidates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.dispatch_candidates(uuid) TO service_role;
REVOKE ALL ON FUNCTION api.system_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.system_offer(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION api.system_give_up(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.system_give_up(uuid) TO service_role;
REVOKE ALL ON FUNCTION api.pending_auto_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.pending_auto_orders() TO service_role;

-- 7 --------------------------------------------------------------------------------------------------------

-- The order detail keeps its body and gains three columns at the end: the old function moves to app and the new one
-- adds cancel_costs_fee, fine and reason (the reason of the latest change, e.g. no_courier).
ALTER FUNCTION api.order_detail(uuid) SET SCHEMA app;
ALTER FUNCTION app.order_detail(uuid) RENAME TO order_detail_base;
REVOKE ALL ON FUNCTION app.order_detail_base(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION api.order_detail(p_order_id uuid)
RETURNS TABLE (
  id uuid,
  city_id uuid,
  state text,
  version int,
  customer_id uuid,
  customer_name text,
  customer_phone text,
  courier_id uuid,
  courier_name text,
  courier_phone text,
  offer_id uuid,
  offer_expires_at timestamptz,
  address_id uuid,
  zone_id uuid,
  zone_name text,
  address_street text,
  address_landmark text,
  address_point extensions.geometry,
  request_text text,
  purchase_place_text text,
  purchase_point extensions.geometry,
  budget_piastres bigint,
  delivery_fee_piastres bigint,
  quoted_price_piastres bigint,
  approved_price_piastres bigint,
  payment_method text,
  payment_state text,
  needs_clarification boolean,
  question text,
  answer text,
  amount_due_piastres bigint,
  collected_piastres bigint,
  allowed_actions text[],
  created_at timestamptz,
  updated_at timestamptz,
  photo_items jsonb,
  cancel_costs_fee boolean,
  fine jsonb,
  reason text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT b.*, app.cancel_costs_fee(b.id), app.order_fine_json(b.id), app.order_last_reason(b.id)
  FROM app.order_detail_base(p_order_id) b;
$$;

REVOKE ALL ON FUNCTION api.order_detail(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.order_detail(uuid) TO authenticated;

-- The courier's current order gains its fine at the end. An order with a fine is already over, so the courier reads
-- due fines from api.courier_fines.
CREATE OR REPLACE VIEW api.courier_current_order
WITH (security_invoker = true)
AS
SELECT
  o.id,
  o.city_id,
  o.state,
  o.version,
  o.customer_id,
  cust.name AS customer_name,
  cust.phone AS customer_phone,
  o.zone_id,
  z.name AS zone_name,
  a.street AS address_street,
  a.landmark AS address_landmark,
  a.point AS address_point,
  o.request_text,
  o.purchase_place_text,
  o.purchase_point,
  o.budget_piastres,
  o.delivery_fee_piastres,
  o.quoted_price_piastres,
  o.approved_price_piastres,
  o.payment_method,
  o.payment_state,
  o.amount_due_piastres,
  o.collected_piastres,
  app.order_allowed_actions(
    o.id, o.state, o.customer_id, o.courier_id, o.city_id,
    o.needs_clarification, o.quoted_price_piastres, o.budget_piastres,
    o.approved_price_piastres, o.payment_method, o.payment_state
  ) AS allowed_actions,
  o.created_at,
  o.updated_at,
  app.courier_customer_face(o.id) AS customer_face,
  app.order_fine_json(o.id) AS fine
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
WHERE o.courier_id = auth.uid()
  AND app.courier_can_see_customer(o.state);

-- GET /v1/me/fines: the customer's own fines still due.
CREATE FUNCTION api.my_fines()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF app.current_user_role() IS DISTINCT FROM 'customer' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  RETURN jsonb_build_object('due', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'order_id', f.order_id,
        'amount_piastres', f.amount_piastres,
        'created_at', app.iso_utc(f.created_at)
      )
      ORDER BY f.created_at, f.id
    )
    FROM app.customer_fines f
    WHERE f.customer_id = v_uid AND f.status = 'due'
  ), '[]'::jsonb));
END;
$$;

-- GET /v1/courier/fines: fines still due on orders the courier carried, with whom to collect from.
CREATE FUNCTION api.courier_fines()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF app.current_user_role() IS DISTINCT FROM 'courier' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  RETURN jsonb_build_object('due', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'order_id', f.order_id,
        'amount_piastres', f.amount_piastres,
        'customer_name', cust.name,
        'customer_phone', cust.phone,
        'created_at', app.iso_utc(f.created_at)
      )
      ORDER BY f.created_at, f.id
    )
    FROM app.customer_fines f
    JOIN app.orders o ON o.id = f.order_id
    JOIN app.profiles cust ON cust.id = f.customer_id
    WHERE o.courier_id = v_uid AND f.status = 'due'
  ), '[]'::jsonb));
END;
$$;

-- POST /v1/courier/orders/:id/fine: the order's courier records that they collected its due fine.
CREATE FUNCTION api.courier_collect_fine(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_fine app.customer_fines%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF app.current_user_role() IS DISTINCT FROM 'courier' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;
  IF p_order_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM app.orders o WHERE o.id = p_order_id AND o.courier_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  SELECT * INTO v_fine FROM app.customer_fines f WHERE f.order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  IF v_fine.status <> 'due' THEN
    RAISE EXCEPTION 'guard_failed:fine_not_due' USING ERRCODE = 'PT422';
  END IF;

  UPDATE app.customer_fines
  SET status = 'paid', settled_at = now(), settled_by = v_uid, settled_role = 'courier'
  WHERE id = v_fine.id;

  RETURN jsonb_build_object('status', 'paid');
END;
$$;

-- GET /v1/admin/fines?status=: the fines of the admin's city, newest first.
CREATE FUNCTION api.admin_fines(p_status text DEFAULT 'due')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('due', 'paid', 'forgiven', 'all') THEN
    RAISE EXCEPTION 'invalid_payload:status' USING ERRCODE = 'PT400';
  END IF;
  RETURN jsonb_build_object('fines', COALESCE((
    SELECT jsonb_agg(app.fine_json(f.id) ORDER BY f.created_at DESC, f.id DESC)
    FROM app.customer_fines f
    WHERE f.city_id = v_city
      AND (p_status = 'all' OR f.status = p_status)
  ), '[]'::jsonb));
END;
$$;

-- POST /v1/admin/fines/:id {status}: the office marks a due fine paid or forgiven.
CREATE FUNCTION api.admin_settle_fine(p_fine_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_fine app.customer_fines%ROWTYPE;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('paid', 'forgiven') THEN
    RAISE EXCEPTION 'invalid_payload:status' USING ERRCODE = 'PT400';
  END IF;
  SELECT * INTO v_fine FROM app.customer_fines f WHERE f.id = p_fine_id AND f.city_id = v_city FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  IF v_fine.status <> 'due' THEN
    RAISE EXCEPTION 'guard_failed:fine_not_due' USING ERRCODE = 'PT422';
  END IF;
  UPDATE app.customer_fines
  SET status = p_status, settled_at = now(), settled_by = auth.uid(), settled_role = 'admin'
  WHERE id = v_fine.id;
  RETURN app.fine_json(v_fine.id);
END;
$$;

-- POST /v1/admin/customers/:id/block {blocked}: a customer of the admin's city (their profile's city, or any order
-- there) is blocked or let back in.
CREATE FUNCTION api.admin_block_customer(p_customer_id uuid, p_blocked boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
BEGIN
  IF p_blocked IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:blocked' USING ERRCODE = 'PT400';
  END IF;
  UPDATE app.profiles p
  SET blocked = p_blocked, updated_at = now()
  WHERE p.id = p_customer_id
    AND p.role = 'customer'
    AND (
      p.city_id = v_city
      OR EXISTS (SELECT 1 FROM app.orders o WHERE o.customer_id = p.id AND o.city_id = v_city)
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  RETURN jsonb_build_object('blocked', p_blocked);
END;
$$;

REVOKE ALL ON FUNCTION api.my_fines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.my_fines() TO authenticated;
REVOKE ALL ON FUNCTION api.courier_fines() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.courier_fines() TO authenticated;
REVOKE ALL ON FUNCTION api.courier_collect_fine(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.courier_collect_fine(uuid) TO authenticated;
REVOKE ALL ON FUNCTION api.admin_fines(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.admin_fines(text) TO authenticated;
REVOKE ALL ON FUNCTION api.admin_settle_fine(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.admin_settle_fine(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION api.admin_block_customer(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.admin_block_customer(uuid, boolean) TO authenticated;

-- The dashboard timeline gains, in its order object, the customer's id, whether they are blocked and the order's fine,
-- and each event's payload (for example by = phone or whatsapp on a price answer).
CREATE OR REPLACE FUNCTION api.admin_order_timeline(p_order_id uuid)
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
      'customer_id', o.customer_id,
      'customer_name', cust.name,
      'customer_phone', cust.phone,
      'customer_blocked', cust.blocked,
      'courier_name', cour.name,
      'address', concat_ws('، ', nullif(trim(a.street), ''), nullif(trim(a.landmark), '')),
      'budget_piastres', o.budget_piastres,
      'delivery_fee_piastres', o.delivery_fee_piastres,
      'quoted_price_piastres', o.quoted_price_piastres,
      'approved_price_piastres', o.approved_price_piastres,
      'amount_due_piastres', o.amount_due_piastres,
      'collected_piastres', o.collected_piastres,
      'payment_method', o.payment_method,
      'created_at', app.iso_utc(o.created_at),
      'fine', (
        SELECT jsonb_build_object('id', f.id, 'amount_piastres', f.amount_piastres, 'status', f.status)
        FROM app.customer_fines f
        WHERE f.order_id = o.id
      )
    ),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'at', app.iso_utc(e.created_at),
        'action', e.action,
        'from_state', e.from_state,
        'to_state', e.to_state,
        'actor_role', e.actor_role,
        'actor_name', nullif(ap.name, ''),
        'reason', e.reason,
        -- Photo paths stay inside: the Worker signs photos[] and never hands a path out.
        'payload', e.payload - 'price_attachment_path' - 'receipt_attachment_path'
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

-- 8 --------------------------------------------------------------------------------------------------------

-- Same as before except mark_purchased: listed only once the current price was approved, by the customer in the app
-- or recorded by the courier from a call or a chat.
CREATE OR REPLACE FUNCTION app.order_allowed_actions(
  p_order_id uuid,
  p_state text,
  p_customer_id uuid,
  p_courier_id uuid,
  p_city_id uuid,
  p_needs_clarification boolean,
  p_quoted_price_piastres bigint,
  p_budget_piastres bigint,
  p_approved_price_piastres bigint,
  p_payment_method text,
  p_payment_state text
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH actor AS (
    SELECT
      auth.uid() AS uid,
      app.current_user_role() AS role,
      app.current_user_city_id() AS city_id
  )
  SELECT COALESCE(
    array_agg(t.action ORDER BY t.action),
    ARRAY[]::text[]
  )
  FROM actor a
  JOIN app.order_transitions t
    ON t.from_state = p_state
   AND t.actor_role = a.role
  WHERE
    (
      (a.role = 'customer' AND p_customer_id = a.uid)
      OR (a.role = 'courier' AND p_courier_id = a.uid)
      OR (a.role = 'admin' AND (a.city_id IS NULL OR a.city_id = p_city_id))
    )
    AND (t.action <> 'approve' OR NOT p_needs_clarification)
    AND (t.action <> 'answer_clarification' OR p_needs_clarification)
    AND (t.action <> 'offer' OR p_payment_method = 'cash' OR p_payment_state = 'confirmed')
    AND (
      t.action <> 'accept_offer'
      OR EXISTS (
        SELECT 1
        FROM app.dispatch_offers dof
        WHERE dof.order_id = p_order_id
          AND dof.courier_id = a.uid
          AND dof.status = 'pending'
          AND dof.expires_at > now()
      )
    )
    AND (
      t.action <> 'mark_purchased'
      OR (p_quoted_price_piastres IS NOT NULL AND p_approved_price_piastres = p_quoted_price_piastres)
    )
    AND (
      t.action <> 'approve_price'
      OR (
        p_quoted_price_piastres IS NOT NULL
        AND p_approved_price_piastres IS DISTINCT FROM p_quoted_price_piastres
      )
    );
$$;
