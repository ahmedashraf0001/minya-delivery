-- Module 4: dispatch_offers, shift commands, and api read views.

CREATE TABLE app.dispatch_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id uuid NOT NULL REFERENCES app.cities(id),
  order_id uuid NOT NULL REFERENCES app.orders(id) ON DELETE CASCADE,
  courier_id uuid NOT NULL REFERENCES app.couriers(id),
  offered_by uuid NOT NULL REFERENCES app.profiles(id),
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT dispatch_offers_status_valid CHECK (
      status IN ('pending', 'accepted', 'declined', 'expired', 'cancelled')
    ),
  expires_at timestamptz NOT NULL,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ix_dispatch_offers_city_id ON app.dispatch_offers (city_id);
CREATE INDEX ix_dispatch_offers_order_id ON app.dispatch_offers (order_id);
CREATE INDEX ix_dispatch_offers_courier_id ON app.dispatch_offers (courier_id);
CREATE INDEX ix_dispatch_offers_offered_by ON app.dispatch_offers (offered_by);
CREATE INDEX ix_dispatch_offers_pending_expires
  ON app.dispatch_offers (expires_at)
  WHERE status = 'pending';

CREATE UNIQUE INDEX ux_dispatch_offers_one_pending_per_order
  ON app.dispatch_offers (order_id)
  WHERE status = 'pending';

CREATE UNIQUE INDEX ux_dispatch_offers_one_pending_per_courier
  ON app.dispatch_offers (courier_id)
  WHERE status = 'pending';

-- RLS on dispatch_offers
ALTER TABLE app.dispatch_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.dispatch_offers FORCE ROW LEVEL SECURITY;

CREATE POLICY dispatch_offers_select_courier
  ON app.dispatch_offers
  FOR SELECT
  TO authenticated
  USING (courier_id = (SELECT auth.uid()));

CREATE POLICY dispatch_offers_select_admin
  ON app.dispatch_offers
  FOR SELECT
  TO authenticated
  USING (
    app.current_user_role() = 'admin'
    AND (app.current_user_city_id() IS NULL OR city_id = app.current_user_city_id())
  );

GRANT SELECT ON app.dispatch_offers TO authenticated;
GRANT ALL ON app.dispatch_offers TO service_role;

-- Shift commands: api.start_shift, api.end_shift
CREATE FUNCTION api.start_shift()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_courier app.couriers%ROWTYPE;
  v_shift app.shifts%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND OR v_profile.role <> 'courier' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  SELECT * INTO v_courier FROM app.couriers WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND OR NOT v_courier.active THEN
    RAISE EXCEPTION 'guard_failed:courier_inactive' USING ERRCODE = 'PT422';
  END IF;

  IF EXISTS (
    SELECT 1 FROM app.shifts s
    WHERE s.courier_id = v_uid AND s.ended_at IS NULL
  ) THEN
    RAISE EXCEPTION 'guard_failed:shift_already_open' USING ERRCODE = 'PT422';
  END IF;

  BEGIN
    INSERT INTO app.shifts (city_id, courier_id, started_at)
    VALUES (v_courier.city_id, v_uid, now())
    RETURNING * INTO v_shift;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'guard_failed:shift_already_open' USING ERRCODE = 'PT422';
  END;

  RETURN jsonb_build_object(
    'id', v_shift.id,
    'city_id', v_shift.city_id,
    'courier_id', v_shift.courier_id,
    'started_at', v_shift.started_at,
    'ended_at', v_shift.ended_at
  );
END;
$$;

REVOKE ALL ON FUNCTION api.start_shift() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.start_shift() TO authenticated;

CREATE FUNCTION api.end_shift()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile app.profiles%ROWTYPE;
  v_shift app.shifts%ROWTYPE;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'PT401';
  END IF;

  SELECT * INTO v_profile FROM app.profiles WHERE id = v_uid;
  IF NOT FOUND OR v_profile.role <> 'courier' THEN
    RAISE EXCEPTION 'transition_not_allowed' USING ERRCODE = 'PT403';
  END IF;

  -- Lock order: courier -> shift (serializes with api.order_command 'offer' which locks order -> courier).
  PERFORM 1
  FROM app.couriers c
  WHERE c.id = v_uid
  FOR UPDATE;

  SELECT * INTO v_shift
  FROM app.shifts s
  WHERE s.courier_id = v_uid AND s.ended_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'guard_failed:no_open_shift' USING ERRCODE = 'PT422';
  END IF;

  -- Refused while the courier holds an active (or offered) order.
  IF EXISTS (
    SELECT 1
    FROM app.orders o
    WHERE o.courier_id = v_uid
      AND app.is_active_order_state(o.state)
  ) THEN
    RAISE EXCEPTION 'guard_failed:active_order_held' USING ERRCODE = 'PT422';
  END IF;

  UPDATE app.shifts
  SET ended_at = now()
  WHERE id = v_shift.id
  RETURNING * INTO v_shift;

  RETURN jsonb_build_object(
    'id', v_shift.id,
    'city_id', v_shift.city_id,
    'courier_id', v_shift.courier_id,
    'started_at', v_shift.started_at,
    'ended_at', v_shift.ended_at
  );
END;
$$;

REVOKE ALL ON FUNCTION api.end_shift() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION api.end_shift() TO authenticated;

-- Helper: exposes ONLY street name for the courier's currently offered order without granting app.addresses RLS access.
CREATE FUNCTION app.courier_offer_street(p_order_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.street
  FROM app.orders o
  JOIN app.addresses a ON a.id = o.address_id
  WHERE o.id = p_order_id
    AND o.courier_id = auth.uid()
    AND o.state = 'offered';
$$;

REVOKE ALL ON FUNCTION app.courier_offer_street(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.courier_offer_street(uuid) TO authenticated, service_role;

-- Computes allowed_actions from app.order_transitions, caller role, ownership, flags, and offer expiry.
-- Other runtime guards (e.g. receipt attachment, reason, courier availability, price limits) may still refuse a listed action.
CREATE FUNCTION app.order_allowed_actions(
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
    -- Ownership check
    (
      (a.role = 'customer' AND p_customer_id = a.uid)
      OR (a.role = 'courier' AND p_courier_id = a.uid)
      OR (a.role = 'admin' AND (a.city_id IS NULL OR a.city_id = p_city_id))
    )
    -- Flag and offer-expiry guards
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
      OR (
        p_quoted_price_piastres IS NOT NULL
        AND (
          p_quoted_price_piastres <= p_budget_piastres
          OR p_approved_price_piastres = p_quoted_price_piastres
        )
      )
    )
    AND (
      t.action <> 'approve_price'
      OR (
        p_quoted_price_piastres IS NOT NULL
        AND p_approved_price_piastres IS DISTINCT FROM p_quoted_price_piastres
      )
    );
$$;

REVOKE ALL ON FUNCTION app.order_allowed_actions(uuid, text, uuid, uuid, uuid, boolean, bigint, bigint, bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app.order_allowed_actions(uuid, text, uuid, uuid, uuid, boolean, bigint, bigint, bigint, text, text) TO authenticated, service_role;

-- API views (all security_invoker = true so underlying RLS is enforced as the caller)

-- 1. Customer view: my orders.
-- Exposes courier name and phone ONLY from accepted until a terminal state.
CREATE VIEW api.my_orders
WITH (security_invoker = true)
AS
SELECT
  o.id,
  o.city_id,
  o.state,
  o.version,
  o.customer_id,
  o.address_id,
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
  CASE
    WHEN app.courier_can_see_customer(o.state)
      THEN cp.name
    ELSE NULL
  END AS courier_name,
  CASE
    WHEN app.courier_can_see_customer(o.state)
      THEN cp.phone
    ELSE NULL
  END AS courier_phone,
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
WHERE o.customer_id = auth.uid()
ORDER BY o.created_at DESC;

-- 2. Courier view: current offer.
-- While offered, exposes zone and street ONLY; NO customer phone, NO landmark, NO exact point.
CREATE VIEW api.courier_current_offer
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
  o.updated_at
FROM app.orders o
JOIN app.dispatch_offers dof
  ON dof.order_id = o.id
 AND dof.courier_id = o.courier_id
 AND dof.status = 'pending'
JOIN app.zones z ON z.id = o.zone_id
WHERE o.courier_id = auth.uid()
  AND o.state = 'offered';

-- 3. Courier view: current active order (accepted through arrived).
-- Exposes full customer contact (name, phone) and full address (zone, street, landmark, point).
CREATE VIEW api.courier_current_order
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
  o.updated_at
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
WHERE o.courier_id = auth.uid()
  AND app.courier_can_see_customer(o.state);

-- 4. Admin view: active order queue, longest wait first.
CREATE VIEW api.admin_order_queue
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
  o.updated_at
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
LEFT JOIN app.profiles cour ON cour.id = o.courier_id
WHERE app.current_user_role() = 'admin'
  AND o.state NOT IN ('delivered', 'cancelled', 'unavailable', 'refused', 'failed')
ORDER BY o.created_at ASC, o.id ASC;

-- 5. Partner manager (and admin) view: partner's couriers.
CREATE VIEW api.partner_couriers
WITH (security_invoker = true)
AS
SELECT
  c.id AS courier_id,
  c.city_id,
  c.partner_id,
  pt.name AS partner_name,
  pr.name AS courier_name,
  pr.phone AS courier_phone,
  c.active,
  (s.id IS NOT NULL) AS on_shift,
  s.started_at AS shift_started_at,
  c.created_at
FROM app.couriers c
JOIN app.partners pt ON pt.id = c.partner_id
JOIN app.profiles pr ON pr.id = c.id
LEFT JOIN app.shifts s ON s.courier_id = c.id AND s.ended_at IS NULL
ORDER BY pr.name ASC, c.id ASC;

GRANT SELECT ON
  api.my_orders,
  api.courier_current_offer,
  api.courier_current_order,
  api.admin_order_queue,
  api.partner_couriers
TO authenticated;
