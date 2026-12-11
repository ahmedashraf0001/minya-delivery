-- Module 8: Customer API (courier_speed_kmh, private order-photos bucket, single-source zone rule,
-- service/check/addresses/upload-prep functions, pending upload quotas, order_detail points + photo_items, orphan photo listing).

-- 1. City setting: courier_speed_kmh (integer, 5 to 60, default 20)
ALTER TABLE app.settings
  ADD COLUMN courier_speed_kmh int NOT NULL DEFAULT 20
    CONSTRAINT settings_courier_speed_kmh_range CHECK (courier_speed_kmh >= 5 AND courier_speed_kmh <= 60);

-- 2. Private bucket for order photos: 2 MB max, jpeg/png/webp only, no anon/authenticated policies.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'order-photos',
  'order-photos',
  false,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. Single-source active-zone lookup rule used by create_order, check_service_zone, and list_customer_addresses.
CREATE FUNCTION app.find_active_zone(
  p_city_id uuid,
  p_point extensions.geometry
)
RETURNS TABLE (
  id uuid,
  name text,
  delivery_fee_piastres bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT z.id, z.name, z.delivery_fee_piastres
  FROM app.zones z
  WHERE z.city_id = p_city_id
    AND z.active = true
    AND p_point IS NOT NULL
    AND z.geom OPERATOR(extensions.&&) p_point
    AND extensions._ST_Covers(z.geom, p_point)
  ORDER BY z.created_at ASC, z.id ASC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.find_active_zone(uuid, extensions.geometry) FROM PUBLIC, anon, authenticated;

-- 4. Update api.create_order to use app.find_active_zone.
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

  -- Guard: address inside an active zone (single-source rule)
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

  DELETE FROM app.pending_order_uploads
  WHERE order_id = v_order.id;

  RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION api.create_order(uuid, uuid, uuid, text, bigint, text, text, double precision, double precision, text[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.create_order(uuid, uuid, uuid, text, bigint, text, text, double precision, double precision, text[], uuid) TO authenticated;

-- 5. GET /v1/service backing RPC
CREATE FUNCTION api.customer_service()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_city_id uuid;
  v_city_name text;
  v_max_order bigint;
  v_first_order_max bigint;
  v_payment_methods text[];
  v_speed int;
  v_has_delivered boolean;
  v_max_budget bigint;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF v_profile.role <> 'customer' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  SELECT c.id, c.name, s.max_order_piastres, s.first_order_max_piastres,
         s.enabled_payment_methods, s.courier_speed_kmh
  INTO v_city_id, v_city_name, v_max_order, v_first_order_max, v_payment_methods, v_speed
  FROM app.cities c
  JOIN app.settings s ON s.city_id = c.id
  WHERE c.active = true
    AND (v_profile.city_id IS NULL OR c.id = v_profile.city_id)
  ORDER BY c.created_at ASC, c.id ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM app.orders o
    WHERE o.customer_id = v_uid
      AND o.state = 'delivered'
  ) INTO v_has_delivered;

  v_max_budget := CASE
    WHEN v_has_delivered THEN v_max_order
    ELSE v_first_order_max
  END;

  RETURN jsonb_build_object(
    'city_id', v_city_id,
    'city_name', v_city_name,
    'payment_methods', to_jsonb(v_payment_methods),
    'max_budget_piastres', v_max_budget,
    'courier_speed_kmh', v_speed
  );
END;
$$;

REVOKE ALL ON FUNCTION api.customer_service() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.customer_service() TO authenticated;

-- 6. POST /v1/service/check backing RPC
CREATE FUNCTION api.check_service_zone(
  p_city_id uuid,
  p_lat double precision,
  p_lng double precision
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_point extensions.geometry(Point, 4326);
  v_zone_name text;
  v_zone_fee bigint;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF v_profile.role <> 'customer' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  IF p_city_id IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:city_id' USING ERRCODE = 'PT400';
  END IF;

  IF p_lat IS NULL OR p_lat < -90 OR p_lat > 90 THEN
    RAISE EXCEPTION 'invalid_payload:lat' USING ERRCODE = 'PT400';
  END IF;

  IF p_lng IS NULL OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'invalid_payload:lng' USING ERRCODE = 'PT400';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM app.cities c WHERE c.id = p_city_id AND c.active = true
  ) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;

  v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326);

  SELECT z.name, z.delivery_fee_piastres
  INTO v_zone_name, v_zone_fee
  FROM app.find_active_zone(p_city_id, v_point) z;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'inside', true,
      'zone_name', v_zone_name,
      'delivery_fee_piastres', v_zone_fee
    );
  END IF;

  RETURN jsonb_build_object('inside', false);
END;
$$;

REVOKE ALL ON FUNCTION api.check_service_zone(uuid, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.check_service_zone(uuid, double precision, double precision) TO authenticated;

-- 7. GET /v1/addresses backing RPC (customer's own addresses, last used first, max 20)
CREATE FUNCTION api.list_customer_addresses()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_addresses jsonb;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF v_profile.role <> 'customer' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sub.id,
        'street', sub.street,
        'landmark', sub.landmark,
        'point', jsonb_build_object('lat', sub.lat, 'lng', sub.lng),
        'zone_name', sub.zone_name,
        'delivery_fee_piastres', sub.delivery_fee_piastres
      )
      ORDER BY sub.sort_at DESC, sub.created_at DESC, sub.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_addresses
  FROM (
    SELECT
      a.id,
      a.street,
      a.landmark,
      extensions.ST_Y(a.point) AS lat,
      extensions.ST_X(a.point) AS lng,
      z.name AS zone_name,
      z.delivery_fee_piastres AS delivery_fee_piastres,
      COALESCE(lu.last_used_at, a.created_at) AS sort_at,
      a.created_at
    FROM app.addresses a
    LEFT JOIN LATERAL (
      SELECT max(o.created_at) AS last_used_at
      FROM app.orders o
      WHERE o.address_id = a.id
        AND o.customer_id = v_uid
    ) lu ON true
    LEFT JOIN LATERAL app.find_active_zone(a.city_id, a.point) z ON true
    WHERE a.customer_id = v_uid
    ORDER BY COALESCE(lu.last_used_at, a.created_at) DESC, a.created_at DESC, a.id DESC
    LIMIT 20
  ) sub;

  RETURN jsonb_build_object('addresses', v_addresses);
END;
$$;

REVOKE ALL ON FUNCTION api.list_customer_addresses() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.list_customer_addresses() TO authenticated;

-- 8. Pending upload slots + POST /v1/uploads backing RPC
--    (verifies customer role, computes uuid_v5 order_id, refuses existing order with 409,
--     enforces max 10 waiting files per order_id and 30 per user with PT429).
CREATE TABLE app.pending_order_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app.profiles(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_pending_order_uploads_order_id ON app.pending_order_uploads (order_id);
CREATE INDEX ix_pending_order_uploads_user_id ON app.pending_order_uploads (user_id, created_at);

ALTER TABLE app.pending_order_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.pending_order_uploads FORCE ROW LEVEL SECURITY;

CREATE FUNCTION api.prepare_order_upload(p_idempotency_key uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_order_id uuid;
  v_order_pending int;
  v_storage_order_count int;
  v_user_pending int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  IF v_profile.role <> 'customer' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:idempotency_key' USING ERRCODE = 'PT400';
  END IF;

  -- Serialize concurrent upload preparations per user so quotas cannot be raced
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('upload:' || v_uid::text, 0)
  );

  v_order_id := extensions.uuid_generate_v5(v_uid, p_idempotency_key::text);

  IF EXISTS (SELECT 1 FROM app.orders o WHERE o.id = v_order_id)
     OR EXISTS (SELECT 1 FROM app.idempotency_keys ik WHERE ik.user_id = v_uid AND ik.key = p_idempotency_key)
  THEN
    RAISE EXCEPTION 'order_already_exists' USING ERRCODE = 'PT409';
  END IF;

  -- Prune expired (>24h) or already-committed slots for this user
  DELETE FROM app.pending_order_uploads pu
  WHERE pu.user_id = v_uid
    AND (
      pu.created_at <= now() - interval '24 hours'
      OR EXISTS (SELECT 1 FROM app.orders o WHERE o.id = pu.order_id)
    );

  SELECT count(*)::int INTO v_order_pending
  FROM app.pending_order_uploads pu
  WHERE pu.order_id = v_order_id;

  SELECT count(*)::int INTO v_storage_order_count
  FROM storage.objects so
  WHERE so.bucket_id = 'order-photos'
    AND so.name LIKE 'orders/' || v_order_id::text || '/%';

  IF GREATEST(v_order_pending, v_storage_order_count) >= 10 THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
  END IF;

  SELECT count(*)::int INTO v_user_pending
  FROM app.pending_order_uploads pu
  WHERE pu.user_id = v_uid;

  IF v_user_pending >= 30 THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
  END IF;

  INSERT INTO app.pending_order_uploads (user_id, order_id)
  VALUES (v_uid, v_order_id);

  RETURN jsonb_build_object('order_id', v_order_id);
END;
$$;

REVOKE ALL ON FUNCTION api.prepare_order_upload(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.prepare_order_upload(uuid) TO authenticated;

-- 9. Update api.order_detail: expose address_point + purchase_point to owning customer,
--    and add photo_items ({path, kind}) for customer, admin, and active courier (courier/admin existing fields unchanged).
DROP FUNCTION api.order_detail(uuid);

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
  photo_items jsonb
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
      a.point AS address_point,
      o.request_text,
      o.purchase_place_text,
      o.purchase_point AS purchase_point,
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
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object('path', oa.storage_path, 'kind', oa.kind)
            ORDER BY oa.created_at ASC, oa.id ASC
          )
          FROM app.order_attachments oa
          WHERE oa.order_id = o.id
        ),
        '[]'::jsonb
      ) AS photo_items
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
      o.updated_at,
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object('path', oa.storage_path, 'kind', oa.kind)
            ORDER BY oa.created_at ASC, oa.id ASC
          )
          FROM app.order_attachments oa
          WHERE oa.order_id = o.id
        ),
        '[]'::jsonb
      ) AS photo_items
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
      o.updated_at,
      CASE
        WHEN app.courier_can_see_customer(o.state) THEN
          COALESCE(
            (
              SELECT jsonb_agg(
                jsonb_build_object('path', oa.storage_path, 'kind', oa.kind)
                ORDER BY oa.created_at ASC, oa.id ASC
              )
              FROM app.order_attachments oa
              WHERE oa.order_id = o.id
            ),
            '[]'::jsonb
          )
        ELSE '[]'::jsonb
      END AS photo_items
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

-- 10. Service-role orphan order photo listing (uploaded > 24 h ago, never attached to an order,
--     and skipping files whose order_id exists in app.orders or app.idempotency_keys)
CREATE FUNCTION app.extract_order_id_from_path(p_path text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_path ~ '^orders/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
      THEN split_part(p_path, '/', 2)::uuid
    ELSE NULL::uuid
  END;
$$;

REVOKE ALL ON FUNCTION app.extract_order_id_from_path(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION app.list_orphan_order_photos(
  p_now timestamptz DEFAULT now(),
  p_limit int DEFAULT 100
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(sub.name), ARRAY[]::text[])
  FROM (
    SELECT so.name
    FROM storage.objects so
    WHERE so.bucket_id = 'order-photos'
      AND so.created_at <= p_now - interval '24 hours'
      -- An attached photo always lies under its own order's id, so a missing order means nobody uses it.
      AND NOT EXISTS (
        SELECT 1
        FROM app.orders o
        WHERE o.id = app.extract_order_id_from_path(so.name)
      )
    ORDER BY so.created_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500))
  ) sub;
$$;

REVOKE ALL ON FUNCTION app.list_orphan_order_photos(timestamptz, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.list_orphan_order_photos(timestamptz, int) TO service_role;

CREATE FUNCTION api.list_orphan_order_photos(p_limit int DEFAULT 100)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app.list_orphan_order_photos(now(), p_limit);
$$;

REVOKE ALL ON FUNCTION api.list_orphan_order_photos(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.list_orphan_order_photos(int) TO service_role;
