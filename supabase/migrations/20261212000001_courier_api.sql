-- Module 9: Courier API
--  1. api.courier_current_order gains address_lat/lng and purchase_lat/lng (plain degrees for the app map).
--  2. api.courier_current_offer gains purchase_lat/lng and trip_distance_m (store -> customer, rounded to 100 m).
--     The customer's exact point stays hidden while the order is only offered.
--  3. api.prepare_courier_upload(order_id, kind): upload slot for the courier's price/receipt photo.

-- 1. Current order: append coordinates (CREATE OR REPLACE VIEW may only append columns).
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
  extensions.ST_Y(a.point::extensions.geometry) AS address_lat,
  extensions.ST_X(a.point::extensions.geometry) AS address_lng,
  extensions.ST_Y(o.purchase_point::extensions.geometry) AS purchase_lat,
  extensions.ST_X(o.purchase_point::extensions.geometry) AS purchase_lng
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
WHERE o.courier_id = auth.uid()
  AND app.courier_can_see_customer(o.state);

-- 2. Offer: store -> customer straight-line distance, rounded to 100 m, only for the offered courier.
CREATE FUNCTION app.courier_offer_trip_m(p_order_id uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (round(
    extensions.ST_Distance(o.purchase_point::extensions.geography, a.point::extensions.geography) / 100.0
  ) * 100)::int
  FROM app.orders o
  JOIN app.addresses a ON a.id = o.address_id
  WHERE o.id = p_order_id
    AND o.courier_id = auth.uid()
    AND o.state = 'offered'
    AND o.purchase_point IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION app.courier_offer_trip_m(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.courier_offer_trip_m(uuid) TO authenticated, service_role;

CREATE OR REPLACE VIEW api.courier_current_offer
WITH (security_invoker = true)
AS
SELECT
  o.id,
  o.city_id,
  o.state,
  o.version,
  dof.id AS offer_id,
  dof.expires_at AS offer_expires_at,
  o.zone_id,
  z.name AS zone_name,
  app.courier_offer_street(o.id) AS address_street,
  o.request_text,
  o.purchase_place_text,
  o.budget_piastres,
  o.delivery_fee_piastres,
  o.payment_method,
  app.order_allowed_actions(
    o.id, o.state, o.customer_id, o.courier_id, o.city_id,
    o.needs_clarification, o.quoted_price_piastres, o.budget_piastres,
    o.approved_price_piastres, o.payment_method, o.payment_state
  ) AS allowed_actions,
  o.created_at,
  o.updated_at,
  extensions.ST_Y(o.purchase_point::extensions.geometry) AS purchase_lat,
  extensions.ST_X(o.purchase_point::extensions.geometry) AS purchase_lng,
  app.courier_offer_trip_m(o.id) AS trip_distance_m
FROM app.orders o
JOIN app.dispatch_offers dof
  ON dof.order_id = o.id
 AND dof.courier_id = o.courier_id
 AND dof.status = 'pending'
JOIN app.zones z ON z.id = o.zone_id
WHERE o.courier_id = auth.uid()
  AND o.state = 'offered';

-- 3. Courier photo upload slot (price photo at the shop, receipt before mark_purchased).
--    Only the order's own courier, only while at_source or price_pending.
--    At most 6 slots per order and 30 per courier in 24 h, else PT429.
CREATE FUNCTION api.prepare_courier_upload(p_order_id uuid, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_role text;
  v_order app.orders%ROWTYPE;
  v_order_slots int;
  v_user_slots int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT p.role INTO v_role FROM app.profiles p WHERE p.id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;
  IF v_role <> 'courier' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_payload:order_id' USING ERRCODE = 'PT400';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('price', 'receipt') THEN
    RAISE EXCEPTION 'invalid_payload:kind' USING ERRCODE = 'PT400';
  END IF;

  SELECT * INTO v_order FROM app.orders o WHERE o.id = p_order_id;
  IF NOT FOUND OR v_order.courier_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'PT404';
  END IF;
  IF v_order.state NOT IN ('at_source', 'price_pending') THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('upload:' || v_uid::text, 0)
  );

  DELETE FROM app.pending_order_uploads pu
  WHERE pu.user_id = v_uid
    AND pu.created_at <= now() - interval '24 hours';

  SELECT count(*)::int INTO v_order_slots
  FROM app.pending_order_uploads pu
  WHERE pu.user_id = v_uid AND pu.order_id = p_order_id;
  IF v_order_slots >= 6 THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
  END IF;

  SELECT count(*)::int INTO v_user_slots
  FROM app.pending_order_uploads pu
  WHERE pu.user_id = v_uid;
  IF v_user_slots >= 30 THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'PT429';
  END IF;

  INSERT INTO app.pending_order_uploads (user_id, order_id)
  VALUES (v_uid, p_order_id);

  RETURN jsonb_build_object('order_id', p_order_id, 'kind', p_kind);
END;
$$;

REVOKE ALL ON FUNCTION api.prepare_courier_upload(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.prepare_courier_upload(uuid, text) TO authenticated;

-- 4. The caller's own open shift (0 or 1 row), so the courier app knows its state after a restart.
CREATE FUNCTION app.my_open_shift()
RETURNS TABLE (id uuid, city_id uuid, started_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id, s.city_id, s.started_at
  FROM app.shifts s
  WHERE s.courier_id = auth.uid()
    AND s.ended_at IS NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.my_open_shift() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.my_open_shift() TO authenticated;

CREATE VIEW api.courier_open_shift
WITH (security_invoker = true)
AS
SELECT s.id, s.city_id, s.started_at
FROM app.my_open_shift() s;

GRANT SELECT ON api.courier_open_shift TO authenticated;
