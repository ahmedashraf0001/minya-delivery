-- The courier's order flow: problems the courier reports without stopping, closing an order the shop cannot fill,
-- the customer's "not received", moving the drop point, choosing the shop, and the office's flag list.
-- Contract: docs/ORDER_STATES.md, docs/COURIER_API.md, docs/CUSTOMER_API.md.
--
-- 1. app.order_flags and the order columns the flow needs.
-- 2. New transition rows (actions that keep the state, and the courier's close).
-- 3. Payload helpers.
-- 4. app.apply_order_action: the courier-flow actions added to the one place an order changes.
-- 5. The customer's not-received route and the office's resolve command.
-- 6. Reads: the dashboard queue and timeline, the courier and customer order, allowed_actions.

-- 1 --------------------------------------------------------------------------------------------------------

CREATE TABLE app.order_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Order of raising; created_at alone ties inside one transaction.
  seq bigint GENERATED ALWAYS AS IDENTITY,
  city_id uuid NOT NULL REFERENCES app.cities(id),
  order_id uuid NOT NULL REFERENCES app.orders(id) ON DELETE CASCADE,
  kind text NOT NULL
    CONSTRAINT order_flags_kind_valid CHECK (kind IN (
      'shop_closed', 'item_missing', 'bought_elsewhere', 'no_answer', 'no_receipt',
      'address_changed', 'customer_absent', 'far_from_shop', 'other', 'not_received'
    )),
  note text
    CONSTRAINT order_flags_note_length CHECK (note IS NULL OR length(note) <= 500),
  photo_path text
    CONSTRAINT order_flags_photo_path_valid CHECK (photo_path IS NULL OR app.is_valid_attachment_path(order_id, photo_path)),
  point extensions.geometry(Point, 4326),
  by uuid NOT NULL REFERENCES app.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES app.profiles(id),
  CONSTRAINT order_flags_resolved_together CHECK ((resolved_at IS NULL) = (resolved_by IS NULL))
);

CREATE INDEX ix_order_flags_order ON app.order_flags (order_id, created_at);
CREATE INDEX ix_order_flags_city ON app.order_flags (city_id, created_at);
CREATE INDEX ix_order_flags_by ON app.order_flags (by);
CREATE INDEX ix_order_flags_resolved_by ON app.order_flags (resolved_by);

-- Read and written only through the functions below.
ALTER TABLE app.order_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.order_flags FORCE ROW LEVEL SECURITY;
GRANT ALL ON app.order_flags TO service_role;

-- shop_id: where the courier chose to buy. drop_point: where the courier moved the delivery to (the customer's
-- address row is shared with their other orders and is never changed); original_drop_point keeps the first place.
-- delivered_point: where the courier stood when marking the order delivered.
ALTER TABLE app.orders
  ADD COLUMN shop_id uuid REFERENCES app.shops(id) ON DELETE SET NULL,
  ADD COLUMN drop_point extensions.geometry(Point, 4326),
  ADD COLUMN original_drop_point extensions.geometry(Point, 4326),
  ADD COLUMN delivered_point extensions.geometry(Point, 4326);

CREATE INDEX ix_orders_shop_id ON app.orders (shop_id);

-- 2 --------------------------------------------------------------------------------------------------------

INSERT INTO app.order_transitions (from_state, action, to_state, actor_role, reason_required) VALUES
  ('accepted',      'report_problem',    'accepted',      'courier',  false),
  ('at_source',     'report_problem',    'at_source',     'courier',  false),
  ('price_pending', 'report_problem',    'price_pending', 'courier',  false),
  ('purchased',     'report_problem',    'purchased',     'courier',  false),
  ('on_the_way',    'report_problem',    'on_the_way',    'courier',  false),
  ('arrived',       'report_problem',    'arrived',       'courier',  false),
  ('at_source',     'close_unavailable', 'unavailable',   'courier',  true),
  ('price_pending', 'close_unavailable', 'unavailable',   'courier',  true),
  ('purchased',     'move_drop',         'purchased',     'courier',  false),
  ('on_the_way',    'move_drop',         'on_the_way',    'courier',  false),
  ('arrived',       'move_drop',         'arrived',       'courier',  false),
  ('accepted',      'set_purchase_shop', 'accepted',      'courier',  false),
  ('at_source',     'set_purchase_shop', 'at_source',     'courier',  false),
  ('price_pending', 'set_purchase_shop', 'price_pending', 'courier',  false),
  ('delivered',     'report_not_received', 'delivered',   'customer', false);

-- 3 --------------------------------------------------------------------------------------------------------

-- The point named by lat and lng in a payload; null when neither key is there.
CREATE FUNCTION app.payload_point(p_payload jsonb)
RETURNS extensions.geometry
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_lat double precision;
  v_lng double precision;
BEGIN
  IF NOT (p_payload ? 'lat') AND NOT (p_payload ? 'lng') THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_payload -> 'lat') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'invalid_payload:lat' USING ERRCODE = 'PT400';
  END IF;
  IF jsonb_typeof(p_payload -> 'lng') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'invalid_payload:lng' USING ERRCODE = 'PT400';
  END IF;
  v_lat := (p_payload ->> 'lat')::double precision;
  v_lng := (p_payload ->> 'lng')::double precision;
  IF v_lat NOT BETWEEN -90 AND 90 THEN
    RAISE EXCEPTION 'invalid_payload:lat' USING ERRCODE = 'PT400';
  END IF;
  IF v_lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'invalid_payload:lng' USING ERRCODE = 'PT400';
  END IF;
  RETURN extensions.ST_SetSRID(extensions.ST_MakePoint(v_lng, v_lat), 4326);
END;
$$;

-- An optional short text from a payload: trimmed, at most 500 characters, null when absent or blank.
CREATE FUNCTION app.payload_note(p_payload jsonb, p_key text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_text text;
BEGIN
  IF NOT (p_payload ? p_key) THEN
    RETURN NULL;
  END IF;
  v_text := app.jsonb_extract_text(p_payload, p_key);
  IF length(v_text) > 500 THEN
    RAISE EXCEPTION 'invalid_payload:%', p_key USING ERRCODE = 'PT400';
  END IF;
  RETURN NULLIF(trim(v_text), '');
END;
$$;

REVOKE ALL ON FUNCTION app.payload_point(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.payload_note(jsonb, text) FROM PUBLIC, anon, authenticated;

-- The customer sees the reason the system or the courier gave for an order that cannot be filled.
CREATE OR REPLACE FUNCTION app.order_last_reason(p_order_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN e.reason IN ('no_courier', 'price_refused', 'shop_closed', 'item_missing') THEN e.reason END
  FROM app.order_events e
  WHERE e.order_id = p_order_id
  ORDER BY e.version DESC
  LIMIT 1;
$$;

-- 4 --------------------------------------------------------------------------------------------------------

-- The one place an order changes, as in 20261218000003 with the courier-flow actions added.
CREATE OR REPLACE FUNCTION app.apply_order_action(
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
  v_by text;
  v_point extensions.geometry(Point, 4326);
  v_flag_kind text;
  v_flag_note text;
  v_flag_photo text;
  v_flag_point extensions.geometry(Point, 4326);
  v_shop_id uuid;
  v_shop app.shops%ROWTYPE;
  v_new_shop_id uuid;
  v_new_purchase_point extensions.geometry(Point, 4326);
  v_new_purchase_place text;
  v_new_drop_point extensions.geometry(Point, 4326);
  v_new_original_drop extensions.geometry(Point, 4326);
  v_new_delivered_point extensions.geometry(Point, 4326);
  v_price_at timestamptz;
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
    WHEN 'arrive_at_source'     THEN ARRAY['far_reason', 'lat', 'lng']::text[]
    WHEN 'reassign'             THEN ARRAY['reason']::text[]
    WHEN 'enter_price'          THEN ARRAY['quoted_price_piastres', 'price_attachment_path']::text[]
    WHEN 'mark_purchased'       THEN ARRAY['receipt_attachment_path', 'goods_photo_path']::text[]
    WHEN 'start_delivery'       THEN ARRAY[]::text[]
    WHEN 'arrive_at_customer'   THEN ARRAY[]::text[]
    WHEN 'mark_delivered'       THEN ARRAY['collected_piastres', 'lat', 'lng']::text[]
    WHEN 'mark_refused'         THEN ARRAY['reason']::text[]
    WHEN 'mark_failed'          THEN ARRAY['reason']::text[]
    WHEN 'cancel'               THEN ARRAY['reason']::text[]
    WHEN 'ask_clarification'    THEN ARRAY['question']::text[]
    WHEN 'answer_clarification' THEN ARRAY['answer']::text[]
    WHEN 'approve_price'        THEN ARRAY['by']::text[]
    WHEN 'reject_price'         THEN ARRAY['by']::text[]
    WHEN 'close_unavailable'    THEN ARRAY['reason', 'note']::text[]
    WHEN 'report_problem'       THEN ARRAY['kind', 'note', 'photo_path']::text[]
    WHEN 'move_drop'            THEN ARRAY['lat', 'lng']::text[]
    WHEN 'set_purchase_shop'    THEN ARRAY['shop_id']::text[]
    WHEN 'report_not_received'  THEN ARRAY['note']::text[]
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
      IF v_payload ? 'by' THEN
        v_by := app.jsonb_extract_text(v_payload, 'by');
      END IF;
      -- no_answer: the customer did not pick up; only a refusal may say so, and only after a wait (below).
      IF v_by IS NULL OR NOT (v_by IN ('phone', 'whatsapp') OR (p_action = 'reject_price' AND v_by = 'no_answer')) THEN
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

  -- A courier closing an order says only what they found at the shop.
  IF p_action = 'close_unavailable' AND v_reason NOT IN ('shop_closed', 'item_missing') THEN
    RAISE EXCEPTION 'invalid_payload:reason' USING ERRCODE = 'PT400';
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
  v_new_shop_id             := v_order.shop_id;
  v_new_purchase_point      := v_order.purchase_point;
  v_new_purchase_place      := v_order.purchase_place_text;
  v_new_drop_point          := v_order.drop_point;
  v_new_original_drop       := v_order.original_drop_point;
  v_new_delivered_point     := v_order.delivered_point;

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
      -- Standing far from the pin is allowed, but the office hears about it.
      v_point := app.payload_point(v_payload);
      IF v_payload ? 'far_reason' THEN
        v_flag_kind := 'far_from_shop';
        v_flag_note := app.payload_note(v_payload, 'far_reason');
        v_flag_point := v_point;
      END IF;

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
      IF v_by = 'no_answer' THEN
        -- A customer who already agreed to the current price did answer.
        IF v_order.approved_price_piastres IS NOT DISTINCT FROM v_order.quoted_price_piastres THEN
          RAISE EXCEPTION 'guard_failed:price_answered' USING ERRCODE = 'PT422';
        END IF;
        SELECT max(e.created_at) INTO v_price_at
        FROM app.order_events e
        WHERE e.order_id = v_order.id AND e.action = 'enter_price';
        IF v_price_at IS NULL OR v_price_at > now() - interval '5 minutes' THEN
          RAISE EXCEPTION 'guard_failed:too_soon' USING ERRCODE = 'PT422';
        END IF;
        v_flag_kind := 'no_answer';
      END IF;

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

      -- No receipt to be had: a photo of the goods stands in, and the office is told.
      IF v_payload ? 'goods_photo_path' THEN
        IF v_payload ? 'receipt_attachment_path' THEN
          RAISE EXCEPTION 'invalid_payload:goods_photo_path' USING ERRCODE = 'PT400';
        END IF;
        v_att_path := app.jsonb_extract_text(v_payload, 'goods_photo_path');
        IF NOT app.is_valid_attachment_path(v_order.id, v_att_path) THEN
          RAISE EXCEPTION 'invalid_payload:goods_photo_path' USING ERRCODE = 'PT400';
        END IF;
        INSERT INTO app.order_attachments (city_id, order_id, uploaded_by, storage_path, kind)
        VALUES (v_order.city_id, v_order.id, p_actor_id, v_att_path, 'receipt');
        v_flag_kind := 'no_receipt';
        v_flag_photo := v_att_path;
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
      v_new_delivered_point := COALESCE(app.payload_point(v_payload), v_new_delivered_point);

    WHEN 'cancel' THEN
      IF v_order.state = 'offered' THEN
        UPDATE app.dispatch_offers
        SET status = 'cancelled', responded_at = now()
        WHERE order_id = v_order.id AND status = 'pending';
        v_new_courier_id := NULL;
      END IF;

    WHEN 'mark_unavailable' THEN
      NULL;

    WHEN 'close_unavailable' THEN
      v_flag_kind := v_reason;
      v_flag_note := app.payload_note(v_payload, 'note');

    WHEN 'report_problem' THEN
      v_flag_kind := app.jsonb_extract_text(v_payload, 'kind');
      IF v_flag_kind NOT IN (
        'shop_closed', 'item_missing', 'bought_elsewhere', 'no_answer', 'no_receipt',
        'address_changed', 'customer_absent', 'far_from_shop', 'other'
      ) THEN
        RAISE EXCEPTION 'invalid_payload:kind' USING ERRCODE = 'PT400';
      END IF;
      v_flag_note := app.payload_note(v_payload, 'note');
      IF v_payload ? 'photo_path' THEN
        v_flag_photo := app.jsonb_extract_text(v_payload, 'photo_path');
        IF NOT app.is_valid_attachment_path(v_order.id, v_flag_photo) THEN
          RAISE EXCEPTION 'invalid_payload:photo_path' USING ERRCODE = 'PT400';
        END IF;
      END IF;

    WHEN 'move_drop' THEN
      v_point := app.payload_point(v_payload);
      IF v_point IS NULL THEN
        RAISE EXCEPTION 'invalid_payload:lat' USING ERRCODE = 'PT400';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM app.cities c
        WHERE c.id = v_order.city_id AND extensions.ST_Contains(c.bounds, v_point)
      ) THEN
        RAISE EXCEPTION 'guard_failed:outside_city' USING ERRCODE = 'PT422';
      END IF;
      -- The customer's own address is left alone; the first move keeps where the order started.
      IF v_new_original_drop IS NULL THEN
        SELECT a.point INTO v_new_original_drop FROM app.addresses a WHERE a.id = v_order.address_id;
      END IF;
      v_new_drop_point := v_point;
      v_flag_kind := 'address_changed';
      v_flag_point := v_point;

    WHEN 'set_purchase_shop' THEN
      BEGIN
        v_shop_id := app.jsonb_extract_text(v_payload, 'shop_id')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'invalid_payload:shop_id' USING ERRCODE = 'PT400';
      END;
      SELECT * INTO v_shop
      FROM app.shops s
      WHERE s.id = v_shop_id AND s.city_id = v_order.city_id AND s.active;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'guard_failed:shop_unavailable' USING ERRCODE = 'PT422';
      END IF;
      v_new_shop_id := v_shop.id;
      v_new_purchase_point := v_shop.point;
      v_new_purchase_place := v_shop.name;

    WHEN 'report_not_received' THEN
      IF NOT EXISTS (
        SELECT 1 FROM app.order_events e
        WHERE e.order_id = v_order.id AND e.to_state = 'delivered' AND e.created_at > now() - interval '24 hours'
      ) THEN
        RAISE EXCEPTION 'guard_failed:too_late' USING ERRCODE = 'PT422';
      END IF;
      IF EXISTS (SELECT 1 FROM app.order_flags f WHERE f.order_id = v_order.id AND f.kind = 'not_received') THEN
        RAISE EXCEPTION 'guard_failed:already_reported' USING ERRCODE = 'PT422';
      END IF;
      v_flag_kind := 'not_received';
      v_flag_note := app.payload_note(v_payload, 'note');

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
      shop_id = v_new_shop_id,
      purchase_point = v_new_purchase_point,
      purchase_place_text = v_new_purchase_place,
      drop_point = v_new_drop_point,
      original_drop_point = v_new_original_drop,
      delivered_point = v_new_delivered_point,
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

  IF v_flag_kind IS NOT NULL THEN
    INSERT INTO app.order_flags (city_id, order_id, kind, note, photo_path, point, by)
    VALUES (v_order.city_id, v_order.id, v_flag_kind, v_flag_note, v_flag_photo, v_flag_point, p_actor_id);
  END IF;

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
      'fine_piastres', v_fine_piastres,
      'flag_kind', v_flag_kind,
      'by', v_by,
      'quoted_price_piastres', v_order.quoted_price_piastres,
      'delivery_fee_piastres', v_order.delivery_fee_piastres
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

-- 5 --------------------------------------------------------------------------------------------------------

-- POST /v1/orders/:id/not-received: the customer says the delivered order never reached them. Only the order's
-- customer, only a delivered order, within 24 hours, once.
CREATE FUNCTION api.customer_not_received(p_order_id uuid, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM app.orders o
    JOIN app.profiles p ON p.id = o.customer_id
    WHERE o.id = p_order_id AND o.customer_id = v_uid AND p.role = 'customer'
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  RETURN app.apply_order_action(
    p_order_id, v_uid, 'customer', 'report_not_received',
    CASE WHEN p_note IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('note', p_note) END
  );
END;
$$;

-- POST /v1/admin/flags/:id/resolve: the office has dealt with a flag. Resolving again changes nothing.
CREATE FUNCTION api.admin_resolve_flag(p_flag_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_city uuid := app.admin_city_id();
  v_flag app.order_flags%ROWTYPE;
BEGIN
  SELECT * INTO v_flag
  FROM app.order_flags f
  WHERE f.id = p_flag_id AND f.city_id = v_city
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  IF v_flag.resolved_at IS NULL THEN
    UPDATE app.order_flags
    SET resolved_at = now(), resolved_by = auth.uid()
    WHERE id = v_flag.id
    RETURNING * INTO v_flag;
  END IF;

  RETURN jsonb_build_object('id', v_flag.id, 'resolved_at', app.iso_utc(v_flag.resolved_at));
END;
$$;

REVOKE ALL ON FUNCTION api.customer_not_received(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.customer_not_received(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION api.admin_resolve_flag(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.admin_resolve_flag(uuid) TO authenticated;

-- 6 --------------------------------------------------------------------------------------------------------

-- The office's open flags of one order, oldest first: [{id, kind, note, created_at}].
CREATE FUNCTION app.order_open_flags(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', f.id, 'kind', f.kind, 'note', f.note, 'created_at', app.iso_utc(f.created_at)
  ) ORDER BY f.seq), '[]'::jsonb)
  FROM app.order_flags f
  JOIN app.orders o ON o.id = f.order_id
  WHERE f.order_id = p_order_id
    AND f.resolved_at IS NULL
    AND app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR app.current_user_city_id() = o.city_id);
$$;

REVOKE ALL ON FUNCTION app.order_open_flags(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.order_open_flags(uuid) TO authenticated;

-- A delivered order the customer may still report: within 24 hours of delivery and not reported before.
CREATE FUNCTION app.can_report_not_received(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.orders o
    JOIN app.order_events e ON e.order_id = o.id AND e.to_state = 'delivered' AND e.created_at > now() - interval '24 hours'
    WHERE o.id = p_order_id
      AND o.customer_id = auth.uid()
      AND NOT EXISTS (SELECT 1 FROM app.order_flags f WHERE f.order_id = o.id AND f.kind = 'not_received')
  );
$$;

REVOKE ALL ON FUNCTION app.can_report_not_received(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.can_report_not_received(uuid) TO authenticated;

-- The live queue: where the order is going now (a moved drop point wins) and its open flags, at the end.
CREATE OR REPLACE VIEW api.admin_order_queue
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
  o.courier_id,
  cour.name AS courier_name,
  cour.phone AS courier_phone,
  o.zone_id,
  z.name AS zone_name,
  a.street AS address_street,
  a.landmark AS address_landmark,
  o.request_text,
  o.purchase_place_text,
  o.budget_piastres,
  o.delivery_fee_piastres,
  o.quoted_price_piastres,
  o.approved_price_piastres,
  o.payment_method,
  o.payment_state,
  o.needs_clarification,
  o.question,
  o.answer,
  o.amount_due_piastres,
  o.collected_piastres,
  app.order_allowed_actions(
    o.id, o.state, o.customer_id, o.courier_id, o.city_id,
    o.needs_clarification, o.quoted_price_piastres, o.budget_piastres,
    o.approved_price_piastres, o.payment_method, o.payment_state
  ) AS allowed_actions,
  o.created_at,
  o.updated_at,
  extensions.ST_Y(COALESCE(o.drop_point, a.point)) AS address_lat,
  extensions.ST_X(COALESCE(o.drop_point, a.point)) AS address_lng,
  extensions.ST_Y(o.purchase_point) AS purchase_lat,
  extensions.ST_X(o.purchase_point) AS purchase_lng,
  (
    SELECT dof.expires_at
    FROM app.dispatch_offers dof
    WHERE dof.order_id = o.id AND dof.status = 'pending'
  ) AS offer_expires_at,
  app.order_open_flags(o.id) AS open_flags
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
LEFT JOIN app.profiles cour ON cour.id = o.courier_id
WHERE app.current_user_role() = 'admin'
  AND (app.current_user_city_id() IS NULL OR o.city_id = app.current_user_city_id())
  AND o.state NOT IN ('delivered', 'cancelled', 'unavailable', 'refused', 'failed')
ORDER BY o.created_at ASC, o.id ASC;

-- The courier's current order shows the drop point they moved to.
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
  COALESCE(o.drop_point, a.point)::extensions.geometry(Point, 4326) AS address_point,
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

-- The order detail (customer, courier, office) shows the moved drop point wherever it showed the address point.
CREATE OR REPLACE FUNCTION api.order_detail(p_order_id uuid)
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
  SELECT
    b.id, b.city_id, b.state, b.version, b.customer_id, b.customer_name, b.customer_phone,
    b.courier_id, b.courier_name, b.courier_phone, b.offer_id, b.offer_expires_at,
    b.address_id, b.zone_id, b.zone_name, b.address_street, b.address_landmark,
    -- A point the base hides from this person stays hidden.
    CASE WHEN b.address_point IS NULL THEN NULL ELSE COALESCE(o.drop_point, b.address_point) END,
    b.request_text, b.purchase_place_text, b.purchase_point, b.budget_piastres, b.delivery_fee_piastres,
    b.quoted_price_piastres, b.approved_price_piastres, b.payment_method, b.payment_state,
    b.needs_clarification, b.question, b.answer, b.amount_due_piastres, b.collected_piastres,
    b.allowed_actions, b.created_at, b.updated_at, b.photo_items,
    app.cancel_costs_fee(b.id), app.order_fine_json(b.id), app.order_last_reason(b.id)
  FROM app.order_detail_base(p_order_id) b
  JOIN app.orders o ON o.id = b.id;
$$;

-- The timeline gains the order's flags (every one, with who resolved it) and the moved drop point.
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
      'drop_moved', (o.drop_point IS NOT NULL),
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
          - 'goods_photo_path' - 'photo_path'
      ) ORDER BY e.version)
      FROM app.order_events e
      LEFT JOIN app.profiles ap ON ap.id = e.actor_id
      WHERE e.order_id = o.id
    ), '[]'::jsonb),
    -- photo_path is a storage path: the Worker turns it into photo_url and drops it.
    'flags', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', fl.id,
        'kind', fl.kind,
        'note', fl.note,
        'photo_path', fl.photo_path,
        'by_name', nullif(fp.name, ''),
        'created_at', app.iso_utc(fl.created_at),
        'resolved_at', app.iso_utc(fl.resolved_at),
        'resolved_by_name', nullif(rp.name, '')
      ) ORDER BY fl.seq)
      FROM app.order_flags fl
      JOIN app.profiles fp ON fp.id = fl.by
      LEFT JOIN app.profiles rp ON rp.id = fl.resolved_by
      WHERE fl.order_id = o.id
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

-- Same as before, and the customer's "not received" is listed only while it can still be made.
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
    )
    AND (t.action <> 'report_not_received' OR app.can_report_not_received(p_order_id));
$$;
