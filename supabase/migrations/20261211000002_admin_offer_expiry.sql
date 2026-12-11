-- The admin who sent an offer sees when it runs out. The column is added at the end; all others stay as they were.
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
  extensions.ST_X(o.purchase_point) AS purchase_lng,
  (
    SELECT dof.expires_at
    FROM app.dispatch_offers dof
    WHERE dof.order_id = o.id AND dof.status = 'pending'
  ) AS offer_expires_at
FROM app.orders o
JOIN app.zones z ON z.id = o.zone_id
JOIN app.addresses a ON a.id = o.address_id
JOIN app.profiles cust ON cust.id = o.customer_id
LEFT JOIN app.profiles cour ON cour.id = o.courier_id
WHERE app.current_user_role() = 'admin'
  AND (app.current_user_city_id() IS NULL OR o.city_id = app.current_user_city_id())
  AND o.state NOT IN ('delivered', 'cancelled', 'unavailable', 'refused', 'failed')
ORDER BY o.created_at ASC, o.id ASC;
