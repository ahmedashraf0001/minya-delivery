-- Module 6: admin read views (order coordinates in admin_order_queue + admin_couriers).

-- 1. Extend api.admin_order_queue with address and purchase coordinates.
-- Appends new columns at the end so all existing columns keep their names, order, and meaning.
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
  extensions.ST_Y(a.point) AS address_lat,
  extensions.ST_X(a.point) AS address_lng,
  extensions.ST_Y(o.purchase_point) AS purchase_lat,
  extensions.ST_X(o.purchase_point) AS purchase_lng
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
LEFT JOIN app.profiles cour ON cour.id = o.courier_id
WHERE app.current_user_role() = 'admin'
  AND (app.current_user_city_id() IS NULL OR o.city_id = app.current_user_city_id())
  AND o.state NOT IN ('delivered', 'cancelled', 'unavailable', 'refused', 'failed')
ORDER BY o.created_at ASC, o.id ASC;

-- 2. Admin view: active couriers in the admin's city with shift and current open order status.
-- Live courier position never enters Postgres.
CREATE VIEW api.admin_couriers
WITH (security_invoker = true)
AS
SELECT
  c.id AS courier_id,
  pr.name AS name,
  pr.phone AS phone,
  pt.name AS partner_name,
  (s.id IS NOT NULL) AS on_shift,
  s.started_at AS shift_started_at,
  o.id AS current_order_id
FROM app.couriers c
JOIN app.partners pt ON pt.id = c.partner_id
JOIN app.profiles pr ON pr.id = c.id
LEFT JOIN app.shifts s
  ON s.courier_id = c.id
 AND s.ended_at IS NULL
LEFT JOIN app.orders o
  ON o.courier_id = c.id
 AND app.is_active_order_state(o.state)
WHERE app.current_user_role() = 'admin'
  AND (app.current_user_city_id() IS NULL OR c.city_id = app.current_user_city_id())
  AND c.active = true
ORDER BY pr.name ASC, c.id ASC;

GRANT SELECT ON
  api.admin_order_queue,
  api.admin_couriers
TO authenticated;
