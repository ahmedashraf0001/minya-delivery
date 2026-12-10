-- Module 5: outbox, order commands (create_order, order_command), and service-role workers.

CREATE TABLE app.outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  order_id uuid NOT NULL REFERENCES app.orders(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES app.order_events(id) ON DELETE CASCADE,
  topic text NOT NULL CONSTRAINT outbox_topic_non_empty CHECK (length(trim(topic)) > 0),
  payload jsonb NOT NULL,
  attempts int NOT NULL DEFAULT 0 CONSTRAINT outbox_attempts_non_negative CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  last_error text CONSTRAINT outbox_last_error_length CHECK (last_error IS NULL OR length(last_error) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_outbox_city_id ON app.outbox (city_id);
CREATE INDEX ix_outbox_order_id ON app.outbox (order_id);
CREATE INDEX ix_outbox_event_id ON app.outbox (event_id);
CREATE INDEX ix_outbox_pending
  ON app.outbox (available_at, created_at)
  WHERE delivered_at IS NULL AND failed_at IS NULL;

-- Outbox is internal/service_role only: RLS enabled & forced with no authenticated/anon policies.
ALTER TABLE app.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.outbox FORCE ROW LEVEL SECURITY;

GRANT ALL ON app.outbox TO service_role;

-- Helper: validate strict integer bigint from a jsonb field (rejects booleans, strings, floats, arrays, objects).
CREATE FUNCTION app.jsonb_extract_bigint(p_payload jsonb, p_key text)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_val jsonb;
  v_num numeric;
BEGIN
  v_val := p_payload -> p_key;
  IF v_val IS NULL OR jsonb_typeof(v_val) <> 'number' THEN
    RAISE EXCEPTION 'invalid_payload:%', p_key USING ERRCODE = 'PT400';
  END IF;

  v_num := (v_val #>> '{}')::numeric;
  IF v_num <> trunc(v_num) THEN
    RAISE EXCEPTION 'invalid_payload:%', p_key USING ERRCODE = 'PT400';
  END IF;

  RETURN v_num::bigint;
EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN
  RAISE EXCEPTION 'invalid_payload:%', p_key USING ERRCODE = 'PT400';
END;
$$;

REVOKE ALL ON FUNCTION app.jsonb_extract_bigint(jsonb, text) FROM PUBLIC, anon, authenticated;

-- Helper: validate strict non-empty string from a jsonb field.
CREATE FUNCTION app.jsonb_extract_text(p_payload jsonb, p_key text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_val jsonb;
BEGIN
  v_val := p_payload -> p_key;
  IF v_val IS NULL OR jsonb_typeof(v_val) <> 'string' THEN
    RAISE EXCEPTION 'invalid_payload:%', p_key USING ERRCODE = 'PT400';
  END IF;

  RETURN v_val #>> '{}';
END;
$$;

REVOKE ALL ON FUNCTION app.jsonb_extract_text(jsonb, text) FROM PUBLIC, anon, authenticated;

-- Command: api.create_order
CREATE FUNCTION api.create_order(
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
  v_zone app.zones%ROWTYPE;
  v_settings app.settings%ROWTYPE;
  v_has_delivered boolean;
  v_effective_max_piastres bigint;
  v_purchase_point extensions.geometry(Point, 4326);
  v_snapshot jsonb;
  v_order app.orders%ROWTYPE;
  v_event_id uuid;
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

  IF p_request_attachment_paths IS NOT NULL AND COALESCE(cardinality(p_request_attachment_paths), 0) > 10 THEN
    RAISE EXCEPTION 'invalid_payload:request_attachment_paths' USING ERRCODE = 'PT400';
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

  -- Load city settings
  SELECT * INTO v_settings
  FROM app.settings s
  WHERE s.city_id = p_city_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  -- Guard: payment method enabled
  IF NOT (p_payment_method = ANY(v_settings.enabled_payment_methods)) THEN
    RAISE EXCEPTION 'guard_failed:payment_method_disabled' USING ERRCODE = 'PT422';
  END IF;

  -- Guard: budget <= max_order_piastres
  IF p_budget_piastres > v_settings.max_order_piastres THEN
    RAISE EXCEPTION 'guard_failed:budget_exceeds_max' USING ERRCODE = 'PT422';
  END IF;

  -- Guard: budget <= first_order_max_piastres when customer has no delivered order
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

  -- Guard: address inside an active zone
  SELECT z.* INTO v_zone
  FROM app.zones z
  WHERE z.city_id = p_city_id
    AND z.active = true
    AND z.geom OPERATOR(extensions.&&) v_address.point
    AND extensions._ST_Covers(z.geom, v_address.point)
  ORDER BY z.created_at ASC, z.id ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'guard_failed:outside_zone' USING ERRCODE = 'PT422';
  END IF;

  v_snapshot := jsonb_build_object(
    'effective_max_order_piastres', v_effective_max_piastres,
    'max_order_piastres', v_settings.max_order_piastres,
    'first_order_max_piastres', v_settings.first_order_max_piastres,
    'offer_timeout_seconds', v_settings.offer_timeout_seconds,
    'enabled_payment_methods', v_settings.enabled_payment_methods,
    'delivery_fee_piastres', v_zone.delivery_fee_piastres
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
      p_city_id, v_transition.to_state, 1, v_customer_id, v_address.id, v_zone.id,
      trim(p_request_text), NULLIF(trim(COALESCE(p_purchase_place_text, '')), ''), v_purchase_point,
      p_budget_piastres, v_zone.delivery_fee_piastres, p_payment_method,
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

  v_response := jsonb_build_object(
    'id', v_order.id,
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

  RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION api.create_order(uuid, uuid, uuid, text, bigint, text, text, double precision, double precision, text[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.create_order(uuid, uuid, uuid, text, bigint, text, text, double precision, double precision, text[], uuid) TO authenticated;

-- Command: api.order_command (handles every order state transition and state-keeping action after creation)
CREATE FUNCTION api.order_command(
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
  v_transition app.order_transitions%ROWTYPE;
  v_payload jsonb;
  v_req_hash text;
  v_existing app.idempotency_keys%ROWTYPE;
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
  v_event_id uuid;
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

  -- Idempotency check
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

  -- Optimistic concurrency check
  IF v_order.version <> p_expected_version THEN
    RAISE EXCEPTION 'version_conflict'
      USING ERRCODE = 'PT409',
            DETAIL = jsonb_build_object(
              'current_version', v_order.version,
              'current_state', v_order.state
            )::text;
  END IF;

  -- Transition & role check against single-source table app.order_transitions
  SELECT * INTO v_transition
  FROM app.order_transitions
  WHERE from_state = v_order.state
    AND action = p_action
    AND actor_role = v_profile.role;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  -- Payload allowed keys per action
  v_allowed_keys := CASE p_action
    WHEN 'start_review'         THEN ARRAY[]::text[]
    WHEN 'approve'              THEN ARRAY['budget_piastres', 'delivery_fee_piastres']::text[]
    WHEN 'mark_unavailable'     THEN ARRAY['reason']::text[]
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
    WHEN 'approve_price'        THEN ARRAY[]::text[]
    ELSE ARRAY[]::text[]
  END;

  FOR v_key IN SELECT jsonb_object_keys(v_payload) LOOP
    IF NOT (v_key = ANY(v_allowed_keys)) THEN
      RAISE EXCEPTION 'invalid_payload:%', v_key USING ERRCODE = 'PT400';
    END IF;
  END LOOP;

  -- Reason validation when present or required by app.order_transitions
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

  -- Initialize mutable order fields from current row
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

  -- Action-specific guards and state changes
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
          v_uid,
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
        AND dof.courier_id = v_uid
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
        AND courier_id = v_uid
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
        VALUES (v_order.city_id, v_order.id, v_uid, v_att_path, 'price');
      END IF;

    WHEN 'approve_price' THEN
      IF v_order.quoted_price_piastres IS NULL THEN
        RAISE EXCEPTION 'guard_failed:price_missing' USING ERRCODE = 'PT422';
      END IF;
      -- Never overwrite budget_piastres; record the exact customer-approved quoted price.
      v_new_approved_price := v_order.quoted_price_piastres;

    WHEN 'mark_purchased' THEN
      IF v_order.quoted_price_piastres IS NULL
         OR (
           v_order.quoted_price_piastres > v_order.budget_piastres
           AND v_order.approved_price_piastres IS DISTINCT FROM v_order.quoted_price_piastres
         ) THEN
        RAISE EXCEPTION 'guard_failed:price_not_approved' USING ERRCODE = 'PT422';
      END IF;

      IF v_payload ? 'receipt_attachment_path' THEN
        v_att_path := app.jsonb_extract_text(v_payload, 'receipt_attachment_path');
        IF NOT app.is_valid_attachment_path(v_order.id, v_att_path) THEN
          RAISE EXCEPTION 'invalid_payload:receipt_attachment_path' USING ERRCODE = 'PT400';
        END IF;
        INSERT INTO app.order_attachments (city_id, order_id, uploaded_by, storage_path, kind)
        VALUES (v_order.city_id, v_order.id, v_uid, v_att_path, 'receipt');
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

    WHEN 'mark_refused' THEN
      NULL;

    WHEN 'mark_failed' THEN
      NULL;

    ELSE
      RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END CASE;

  -- Persist state change atomically with event, outbox, and idempotency record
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
    v_uid, v_profile.role, v_reason, v_payload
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
      'courier_id', v_order.courier_id,
      'previous_courier_id', CASE
        WHEN v_order.courier_id IS DISTINCT FROM v_prev_courier_id THEN v_prev_courier_id
        ELSE NULL
      END
    )
  );

  v_response := jsonb_build_object(
    'id', v_order.id,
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
    'event_id', v_event_id
  );

  INSERT INTO app.idempotency_keys (user_id, key, action, order_id, request_hash, response)
  VALUES (v_uid, p_idempotency_key, p_action, v_order.id, v_req_hash, v_response);

  RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION api.order_command(uuid, text, int, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.order_command(uuid, text, int, uuid, jsonb) TO authenticated;

-- Service-role only: expire pending dispatch offers past expires_at.
-- Follows strict global lock order: order (FOR UPDATE SKIP LOCKED) -> offer (FOR UPDATE).
CREATE FUNCTION app.expire_offers(p_now timestamptz DEFAULT now())
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_transition app.order_transitions%ROWTYPE;
  v_candidate_order_ids uuid[];
  v_order_id uuid;
  v_order app.orders%ROWTYPE;
  v_offer app.dispatch_offers%ROWTYPE;
  v_prev_courier_id uuid;
  v_event_id uuid;
  v_count int := 0;
BEGIN
  SELECT * INTO v_transition
  FROM app.order_transitions
  WHERE from_state = 'offered'
    AND action = 'expire_offer'
    AND actor_role = 'system';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  -- Pick candidate order ids without locking
  SELECT COALESCE(array_agg(DISTINCT dof.order_id ORDER BY dof.order_id), ARRAY[]::uuid[])
  INTO v_candidate_order_ids
  FROM app.dispatch_offers dof
  WHERE dof.status = 'pending'
    AND dof.expires_at <= p_now;

  FOREACH v_order_id IN ARRAY v_candidate_order_ids LOOP
    -- Lock order first (SKIP LOCKED so concurrent order_command never deadlocks)
    SELECT * INTO v_order
    FROM app.orders o
    WHERE o.id = v_order_id
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    -- Lock offer second and re-check that it is still pending and expired
    SELECT * INTO v_offer
    FROM app.dispatch_offers dof
    WHERE dof.order_id = v_order.id
      AND dof.status = 'pending'
      AND dof.expires_at <= p_now
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    UPDATE app.dispatch_offers
    SET status = 'expired', responded_at = p_now
    WHERE id = v_offer.id;

    IF v_order.state = v_transition.from_state AND v_order.courier_id = v_offer.courier_id THEN
      v_prev_courier_id := v_order.courier_id;

      UPDATE app.orders
      SET
        state = v_transition.to_state,
        courier_id = NULL,
        version = v_order.version + 1,
        updated_at = p_now
      WHERE id = v_order.id
      RETURNING * INTO v_order;

      INSERT INTO app.order_events (
        city_id, order_id, version, action, from_state, to_state,
        actor_id, actor_role, payload
      )
      VALUES (
        v_order.city_id, v_order.id, v_order.version, v_transition.action,
        v_transition.from_state, v_transition.to_state,
        NULL, 'system',
        jsonb_build_object('offer_id', v_offer.id, 'courier_id', v_offer.courier_id)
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
          'actor_id', NULL,
          'actor_role', 'system',
          'customer_id', v_order.customer_id,
          'courier_id', NULL,
          'previous_courier_id', v_prev_courier_id
        )
      );

      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION app.expire_offers(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.expire_offers(timestamptz) TO service_role;

-- Service-role only: claim pending outbox rows with FOR UPDATE SKIP LOCKED, configurable retry backoff, and max attempts.
CREATE FUNCTION app.claim_outbox(
  p_limit int,
  p_now timestamptz DEFAULT now(),
  p_backoff_base_seconds int DEFAULT 30,
  p_backoff_cap_seconds int DEFAULT 300,
  p_max_attempts int DEFAULT 10
)
RETURNS SETOF app.outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 THEN
    RAISE EXCEPTION 'invalid_payload:limit' USING ERRCODE = 'PT400';
  END IF;
  IF p_backoff_base_seconds IS NULL OR p_backoff_base_seconds < 1 THEN
    RAISE EXCEPTION 'invalid_payload:backoff_base_seconds' USING ERRCODE = 'PT400';
  END IF;
  IF p_backoff_cap_seconds IS NULL OR p_backoff_cap_seconds < p_backoff_base_seconds THEN
    RAISE EXCEPTION 'invalid_payload:backoff_cap_seconds' USING ERRCODE = 'PT400';
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts < 1 THEN
    RAISE EXCEPTION 'invalid_payload:max_attempts' USING ERRCODE = 'PT400';
  END IF;

  -- Mark exhausted rows with failed_at so they are never claimed again
  WITH exhausted AS (
    SELECT o.id
    FROM app.outbox o
    WHERE o.delivered_at IS NULL
      AND o.failed_at IS NULL
      AND o.attempts >= p_max_attempts
      AND o.available_at <= p_now
    FOR UPDATE SKIP LOCKED
  )
  UPDATE app.outbox o
  SET failed_at = p_now
  FROM exhausted e
  WHERE o.id = e.id;

  RETURN QUERY
  WITH claimed AS (
    SELECT o.id
    FROM app.outbox o
    WHERE o.delivered_at IS NULL
      AND o.failed_at IS NULL
      AND o.attempts < p_max_attempts
      AND o.available_at <= p_now
    ORDER BY o.available_at ASC, o.created_at ASC, o.id ASC
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE app.outbox o
  SET
    attempts = o.attempts + 1,
    claimed_at = p_now,
    available_at = p_now + pg_catalog.make_interval(
      secs => LEAST(p_backoff_cap_seconds, p_backoff_base_seconds * (o.attempts + 1))
    )
  FROM claimed c
  WHERE o.id = c.id
  RETURNING o.*;
END;
$$;

REVOKE ALL ON FUNCTION app.claim_outbox(int, timestamptz, int, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.claim_outbox(int, timestamptz, int, int, int) TO service_role;

-- Service-role only: mark claimed outbox rows as delivered
CREATE FUNCTION app.mark_outbox_delivered(p_ids uuid[])
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated int;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN 0;
  END IF;

  UPDATE app.outbox
  SET delivered_at = now()
  WHERE id = ANY(p_ids)
    AND delivered_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION app.mark_outbox_delivered(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.mark_outbox_delivered(uuid[]) TO service_role;

-- Service-role only: record a short last_error without changing available_at (already set by claim)
CREATE FUNCTION app.fail_outbox(p_id uuid, p_error text)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated int;
BEGIN
  IF p_id IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE app.outbox
  SET last_error = left(NULLIF(trim(COALESCE(p_error, '')), ''), 500)
  WHERE id = p_id
    AND delivered_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION app.fail_outbox(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.fail_outbox(uuid, text) TO service_role;

-- Service-role only API wrappers for the Worker (PostgREST exposed on api schema)
CREATE FUNCTION api.claim_outbox(p_limit int)
RETURNS SETOF app.outbox
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT * FROM app.claim_outbox(p_limit);
$$;

REVOKE ALL ON FUNCTION api.claim_outbox(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.claim_outbox(int) TO service_role;

CREATE FUNCTION api.mark_outbox_delivered(p_ids uuid[])
RETURNS int
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.mark_outbox_delivered(p_ids);
$$;

REVOKE ALL ON FUNCTION api.mark_outbox_delivered(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.mark_outbox_delivered(uuid[]) TO service_role;

CREATE FUNCTION api.fail_outbox(p_id uuid, p_error text)
RETURNS int
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.fail_outbox(p_id, p_error);
$$;

REVOKE ALL ON FUNCTION api.fail_outbox(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.fail_outbox(uuid, text) TO service_role;

CREATE FUNCTION api.expire_offers()
RETURNS int
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.expire_offers(now());
$$;

REVOKE ALL ON FUNCTION api.expire_offers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.expire_offers() TO service_role;

-- Realtime access authorization for the calling user.
CREATE FUNCTION api.realtime_access(p_order_id uuid DEFAULT NULL)
RETURNS TABLE (
  role text,
  city_id uuid,
  courier_id uuid,
  order_id uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_order app.orders%ROWTYPE;
  v_courier app.couriers%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT p.* INTO v_profile
  FROM app.profiles p
  WHERE p.id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF v_profile.role = 'customer' THEN
    IF p_order_id IS NULL THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;

    SELECT o.* INTO v_order
    FROM app.orders o
    WHERE o.id = p_order_id
      AND o.customer_id = v_uid
      AND o.courier_id IS NOT NULL
      AND app.courier_can_see_customer(o.state);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;

    RETURN QUERY SELECT 'customer'::text, v_order.city_id, v_order.courier_id, v_order.id;
    RETURN;

  ELSIF v_profile.role = 'courier' THEN
    SELECT c.* INTO v_courier
    FROM app.couriers c
    WHERE c.id = v_uid
      AND c.active = true;

    IF NOT FOUND OR NOT EXISTS (
      SELECT 1
      FROM app.shifts s
      WHERE s.courier_id = v_uid
        AND s.ended_at IS NULL
    ) THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
    END IF;

    RETURN QUERY SELECT 'courier'::text, v_courier.city_id, v_uid, NULL::uuid;
    RETURN;

  ELSIF v_profile.role = 'admin' THEN
    RETURN QUERY SELECT 'admin'::text, v_profile.city_id, NULL::uuid, NULL::uuid;
    RETURN;

  ELSE
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION api.realtime_access(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.realtime_access(uuid) TO authenticated;

-- ============================================================
-- H1: Device tokens for push notifications
-- ============================================================
CREATE TABLE app.device_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  platform text NOT NULL
    CONSTRAINT device_tokens_platform_valid CHECK (platform IN ('android', 'web')),
  token text NOT NULL
    CONSTRAINT device_tokens_token_non_empty CHECK (length(trim(token)) > 0 AND length(token) <= 512),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz,
  CONSTRAINT device_tokens_token_unique UNIQUE (token)
);

CREATE INDEX ix_device_tokens_user_id ON app.device_tokens (user_id, updated_at DESC);
CREATE INDEX ix_device_tokens_user_active
  ON app.device_tokens (user_id, updated_at DESC)
  WHERE disabled_at IS NULL;
CREATE INDEX ix_device_tokens_disabled_at
  ON app.device_tokens (disabled_at)
  WHERE disabled_at IS NOT NULL;

ALTER TABLE app.device_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.device_tokens FORCE ROW LEVEL SECURITY;

CREATE POLICY device_tokens_select_self
  ON app.device_tokens
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

GRANT SELECT ON app.device_tokens TO authenticated;
GRANT ALL ON app.device_tokens TO service_role;

CREATE FUNCTION api.register_device_token(p_platform text, p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_clean_token text;
  v_row app.device_tokens%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM app.profiles p WHERE p.id = v_uid) THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF p_platform IS NULL OR p_platform NOT IN ('android', 'web') THEN
    RAISE EXCEPTION 'invalid_payload:platform' USING ERRCODE = 'PT400';
  END IF;

  v_clean_token := NULLIF(trim(COALESCE(p_token, '')), '');
  IF v_clean_token IS NULL OR length(v_clean_token) > 512 THEN
    RAISE EXCEPTION 'invalid_payload:token' USING ERRCODE = 'PT400';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('device_tokens:' || v_uid::text, 0)
  );

  INSERT INTO app.device_tokens (user_id, platform, token, updated_at, disabled_at)
  VALUES (v_uid, p_platform, v_clean_token, clock_timestamp(), NULL)
  ON CONFLICT (token) DO UPDATE
  SET user_id = EXCLUDED.user_id,
      platform = EXCLUDED.platform,
      updated_at = clock_timestamp(),
      disabled_at = NULL
  RETURNING * INTO v_row;

  -- Keep at most 5 active tokens per user (delete surplus rows over 5)
  DELETE FROM app.device_tokens
  WHERE id IN (
    SELECT dt.id
    FROM app.device_tokens dt
    WHERE dt.user_id = v_uid
      AND dt.disabled_at IS NULL
    ORDER BY dt.updated_at DESC, dt.id DESC
    OFFSET 5
  );

  RETURN jsonb_build_object(
    'id', v_row.id,
    'platform', v_row.platform,
    'updated_at', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION api.register_device_token(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.register_device_token(text, text) TO authenticated;

CREATE FUNCTION api.unregister_device_token(p_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_clean_token text;
  v_updated int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM app.profiles p WHERE p.id = v_uid) THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  v_clean_token := NULLIF(trim(COALESCE(p_token, '')), '');
  IF v_clean_token IS NULL OR length(v_clean_token) > 512 THEN
    RAISE EXCEPTION 'invalid_payload:token' USING ERRCODE = 'PT400';
  END IF;

  UPDATE app.device_tokens
  SET disabled_at = now(),
      updated_at = now()
  WHERE token = v_clean_token
    AND user_id = v_uid
    AND disabled_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION api.unregister_device_token(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.unregister_device_token(text) TO authenticated;

CREATE FUNCTION api.device_tokens_for(p_user_ids uuid[])
RETURNS TABLE (
  user_id uuid,
  platform text,
  token text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT dt.user_id, dt.platform, dt.token
  FROM app.device_tokens dt
  WHERE p_user_ids IS NOT NULL
    AND dt.user_id = ANY(p_user_ids)
    AND dt.disabled_at IS NULL
  ORDER BY dt.updated_at DESC, dt.id DESC;
$$;

REVOKE ALL ON FUNCTION api.device_tokens_for(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.device_tokens_for(uuid[]) TO service_role;

CREATE FUNCTION api.disable_device_tokens(p_tokens text[])
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated int;
BEGIN
  IF p_tokens IS NULL OR cardinality(p_tokens) = 0 THEN
    RETURN 0;
  END IF;

  UPDATE app.device_tokens
  SET disabled_at = now(),
      updated_at = now()
  WHERE token = ANY(p_tokens)
    AND disabled_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION api.disable_device_tokens(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.disable_device_tokens(text[]) TO service_role;

CREATE FUNCTION app.prune_disabled_device_tokens(p_now timestamptz DEFAULT now())
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted int;
BEGIN
  DELETE FROM app.device_tokens
  WHERE disabled_at IS NOT NULL
    AND disabled_at <= p_now - interval '30 days';

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION app.prune_disabled_device_tokens(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.prune_disabled_device_tokens(timestamptz) TO service_role;

CREATE FUNCTION api.prune_disabled_device_tokens()
RETURNS int
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.prune_disabled_device_tokens(now());
$$;

REVOKE ALL ON FUNCTION api.prune_disabled_device_tokens() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.prune_disabled_device_tokens() TO service_role;

-- ============================================================
-- H2: api.order_detail(p_order_id) — single-call role-scoped order detail
-- ============================================================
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
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT p.* INTO v_profile
  FROM app.profiles p
  WHERE p.id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF p_order_id IS NULL THEN
    RETURN;
  END IF;

  IF v_profile.role = 'customer' THEN
    RETURN QUERY
    SELECT
      o.id,
      o.city_id,
      o.state,
      o.version,
      o.customer_id,
      NULL::text AS customer_name,
      NULL::text AS customer_phone,
      CASE WHEN app.courier_can_see_customer(o.state) THEN o.courier_id ELSE NULL::uuid END AS courier_id,
      CASE WHEN app.courier_can_see_customer(o.state) THEN cp.name ELSE NULL::text END AS courier_name,
      CASE WHEN app.courier_can_see_customer(o.state) THEN cp.phone ELSE NULL::text END AS courier_phone,
      NULL::uuid AS offer_id,
      NULL::timestamptz AS offer_expires_at,
      o.address_id,
      o.zone_id,
      z.name AS zone_name,
      a.street AS address_street,
      a.landmark AS address_landmark,
      NULL::extensions.geometry AS address_point,
      o.request_text,
      o.purchase_place_text,
      NULL::extensions.geometry AS purchase_point,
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
      o.updated_at
    FROM app.orders o
    JOIN app.zones z ON z.id = o.zone_id
    JOIN app.addresses a ON a.id = o.address_id
    LEFT JOIN app.profiles cp
      ON cp.id = o.courier_id
     AND app.courier_can_see_customer(o.state)
    WHERE o.id = p_order_id
      AND o.customer_id = v_uid;
    RETURN;

  ELSIF v_profile.role = 'admin' THEN
    RETURN QUERY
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
      NULL::uuid AS offer_id,
      NULL::timestamptz AS offer_expires_at,
      o.address_id,
      o.zone_id,
      z.name AS zone_name,
      a.street AS address_street,
      a.landmark AS address_landmark,
      NULL::extensions.geometry AS address_point,
      o.request_text,
      o.purchase_place_text,
      NULL::extensions.geometry AS purchase_point,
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
      o.updated_at
    FROM app.orders o
    JOIN app.zones z ON z.id = o.zone_id
    JOIN app.addresses a ON a.id = o.address_id
    JOIN app.profiles cust ON cust.id = o.customer_id
    LEFT JOIN app.profiles cour ON cour.id = o.courier_id
    WHERE o.id = p_order_id
      AND (v_profile.city_id IS NULL OR o.city_id = v_profile.city_id);
    RETURN;

  ELSIF v_profile.role = 'courier' THEN
    RETURN QUERY
    SELECT
      o.id,
      o.city_id,
      o.state,
      o.version,
      CASE WHEN app.courier_can_see_customer(o.state) THEN o.customer_id ELSE NULL::uuid END AS customer_id,
      CASE WHEN app.courier_can_see_customer(o.state) THEN cust.name ELSE NULL::text END AS customer_name,
      CASE WHEN app.courier_can_see_customer(o.state) THEN cust.phone ELSE NULL::text END AS customer_phone,
      CASE WHEN o.state = 'offered' THEN NULL::uuid ELSE o.courier_id END AS courier_id,
      NULL::text AS courier_name,
      NULL::text AS courier_phone,
      CASE WHEN o.state = 'offered' THEN dof.id ELSE NULL::uuid END AS offer_id,
      CASE WHEN o.state = 'offered' THEN dof.expires_at ELSE NULL::timestamptz END AS offer_expires_at,
      NULL::uuid AS address_id,
      o.zone_id,
      z.name AS zone_name,
      CASE
        WHEN app.courier_can_see_customer(o.state) OR o.state = 'offered' THEN a.street
        ELSE NULL::text
      END AS address_street,
      CASE
        WHEN app.courier_can_see_customer(o.state) THEN a.landmark
        ELSE NULL::text
      END AS address_landmark,
      CASE
        WHEN app.courier_can_see_customer(o.state) THEN a.point
        ELSE NULL::extensions.geometry
      END AS address_point,
      o.request_text,
      o.purchase_place_text,
      CASE
        WHEN app.courier_can_see_customer(o.state) THEN o.purchase_point
        ELSE NULL::extensions.geometry
      END AS purchase_point,
      o.budget_piastres,
      o.delivery_fee_piastres,
      CASE WHEN o.state = 'offered' THEN NULL::bigint ELSE o.quoted_price_piastres END AS quoted_price_piastres,
      CASE WHEN o.state = 'offered' THEN NULL::bigint ELSE o.approved_price_piastres END AS approved_price_piastres,
      o.payment_method,
      CASE WHEN o.state = 'offered' THEN NULL::text ELSE o.payment_state END AS payment_state,
      CASE WHEN o.state = 'offered' THEN NULL::boolean ELSE o.needs_clarification END AS needs_clarification,
      NULL::text AS question,
      NULL::text AS answer,
      CASE WHEN o.state = 'offered' THEN NULL::bigint ELSE o.amount_due_piastres END AS amount_due_piastres,
      CASE WHEN o.state = 'offered' THEN NULL::bigint ELSE o.collected_piastres END AS collected_piastres,
      app.order_allowed_actions(
        o.id, o.state, o.customer_id, o.courier_id, o.city_id,
        o.needs_clarification, o.quoted_price_piastres, o.budget_piastres,
        o.approved_price_piastres, o.payment_method, o.payment_state
      ) AS allowed_actions,
      o.created_at,
      o.updated_at
    FROM app.orders o
    JOIN app.zones z ON z.id = o.zone_id
    JOIN app.addresses a ON a.id = o.address_id
    JOIN app.profiles cust ON cust.id = o.customer_id
    LEFT JOIN app.dispatch_offers dof
      ON dof.order_id = o.id
     AND dof.courier_id = v_uid
     AND dof.status = 'pending'
     AND o.state = 'offered'
    WHERE o.id = p_order_id
      AND o.courier_id = v_uid
      AND (
        o.state = 'offered'
        OR app.courier_can_see_customer(o.state)
        OR o.state IN ('delivered', 'cancelled', 'unavailable', 'refused', 'failed')
      );
    RETURN;
  END IF;

  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION api.order_detail(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.order_detail(uuid) TO authenticated;
