BEGIN;
SELECT plan(92);

CREATE FUNCTION pg_temp.act_as(p_user_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END;
$$;

CREATE TEMP TABLE pg_temp.ctx (k text PRIMARY KEY, v text);
GRANT ALL ON TABLE pg_temp.ctx TO authenticated, service_role;
CREATE FUNCTION pg_temp.id(p_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v::uuid FROM pg_temp.ctx WHERE k = p_k $$;

-- The SQLSTATE and message a statement fails with, or 'ok'.
CREATE FUNCTION pg_temp.err(p_sql text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ' ' || SQLERRM;
END;
$$;

-- One order command by one person with the order's current version, as the apps send it.
CREATE FUNCTION pg_temp.cmd(p_actor uuid, p_order uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_version int;
  v_res jsonb;
BEGIN
  SELECT version INTO v_version FROM app.orders WHERE id = p_order;
  PERFORM pg_temp.act_as(p_actor);
  v_res := api.order_command(p_order, p_action, v_version, gen_random_uuid(), p_payload);
  EXECUTE 'RESET ROLE';
  RETURN v_res;
END;
$$;

-- A customer's own order through the API; its id is kept under p_key.
CREATE FUNCTION pg_temp.order_for(p_key text, p_customer uuid, p_address uuid, p_purchase boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_res jsonb;
BEGIN
  PERFORM pg_temp.act_as(p_customer);
  v_res := api.create_order(
    gen_random_uuid(), '10000000-0000-4000-8000-000000000001', p_address, 'طلب ' || p_key, 8000, 'cash',
    CASE WHEN p_purchase THEN 'السوق' END, CASE WHEN p_purchase THEN 31.3301 END, CASE WHEN p_purchase THEN 30.5302 END
  );
  EXECUTE 'RESET ROLE';
  INSERT INTO pg_temp.ctx VALUES (p_key, v_res->>'id');
  RETURN v_res;
END;
$$;

CREATE FUNCTION pg_temp.candidates(p_order uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v jsonb;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';
  v := app.dispatch_candidates(p_order);
  EXECUTE 'RESET ROLE';
  RETURN v;
END;
$$;

CREATE FUNCTION pg_temp.offer(p_order uuid, p_courier uuid)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';
  v := pg_temp.err(format('SELECT app.system_offer(%L, %L)', p_order, p_courier));
  EXECUTE 'RESET ROLE';
  RETURN v;
END;
$$;

CREATE FUNCTION pg_temp.give_up(p_order uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  v boolean;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';
  v := app.system_give_up(p_order);
  EXECUTE 'RESET ROLE';
  RETURN v;
END;
$$;

-- Seed people: customers 11 (address 1) and 12 (address 3), couriers 21 and 22 (23 is inactive), admin 1.
INSERT INTO pg_temp.ctx VALUES
  ('cust1', '30000000-0000-4000-8000-000000000011'),
  ('cust2', '30000000-0000-4000-8000-000000000012'),
  ('addr1', '40000000-0000-4000-8000-000000000001'),
  ('addr2', '40000000-0000-4000-8000-000000000003'),
  ('cour1', '30000000-0000-4000-8000-000000000021'),
  ('cour2', '30000000-0000-4000-8000-000000000022'),
  ('cour3', '30000000-0000-4000-8000-000000000023'),
  ('admin', '30000000-0000-4000-8000-000000000001');

UPDATE app.settings SET open_minute = NULL, close_minute = NULL;

-- 1. A customer's order skips the office ------------------------------------------------------------------

INSERT INTO pg_temp.ctx VALUES ('a_res', (pg_temp.order_for('a', pg_temp.id('cust1'), pg_temp.id('addr1')))::text);
SELECT is((SELECT v::jsonb ->> 'state' FROM pg_temp.ctx WHERE k = 'a_res'), 'approved', 'a customer''s order is approved at once');
SELECT is((SELECT (v::jsonb ->> 'version')::int FROM pg_temp.ctx WHERE k = 'a_res'), 2, 'create and auto approval are two versions');
SELECT is((SELECT budget_piastres FROM app.orders WHERE id = pg_temp.id('a')), 20000::bigint,
  'the budget becomes the customer''s own limit (first order)');
SELECT results_eq(
  format($$SELECT action, actor_role, actor_id IS NULL FROM app.order_events WHERE order_id = %L ORDER BY version$$, pg_temp.id('a')),
  $$VALUES ('create_order', 'customer', false), ('auto_approve', 'system', true)$$,
  'the history shows the create and the system approval'
);
SELECT is((SELECT count(*)::int FROM app.outbox WHERE order_id = pg_temp.id('a')), 2, 'both changes reach the outbox');
SELECT is((SELECT v::jsonb ->> 'city_id' FROM pg_temp.ctx WHERE k = 'a_res'), '10000000-0000-4000-8000-000000000001',
  'the answer names the city, so the Worker knows which hub to tell');

-- The same key again answers the same approved order.
SELECT pg_temp.act_as(pg_temp.id('cust2'));
INSERT INTO pg_temp.ctx VALUES ('key', gen_random_uuid()::text);
SELECT api.create_order(pg_temp.id('key'), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000003', 'مرتين', 5000, 'cash');
SELECT is(
  (api.create_order(pg_temp.id('key'), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000003', 'مرتين', 5000, 'cash')) ->> 'state',
  'approved', 'a repeated create answers the stored approved order'
);
RESET ROLE;

-- An order the office places for a customer follows the old path.
SELECT pg_temp.act_as(pg_temp.id('admin'));
INSERT INTO pg_temp.ctx VALUES ('adm', (api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001', 'من المكتب', 8000, 'cash', NULL, NULL, NULL, NULL, '30000000-0000-4000-8000-000000000011')) ->> 'id');
RESET ROLE;
SELECT is((SELECT state FROM app.orders WHERE id = pg_temp.id('adm')), 'submitted', 'an admin-created order waits for the office');

-- A city that does not dispatch by itself keeps the old path too.
UPDATE app.settings SET auto_dispatch = false;
SELECT pg_temp.order_for('manual', pg_temp.id('cust2'), pg_temp.id('addr2'));
UPDATE app.settings SET auto_dispatch = true;
SELECT is((SELECT state FROM app.orders WHERE id = pg_temp.id('manual')), 'submitted', 'auto_dispatch = false keeps orders for the office');

SELECT is(app.order_is_auto(pg_temp.id('a')), true, 'the auto order is auto');
SELECT is(app.order_is_auto(pg_temp.id('adm')), false, 'the office order is not');

-- 2. Who can get it ----------------------------------------------------------------------------------------

SELECT pg_temp.act_as(pg_temp.id('cour1'));
SELECT api.start_shift();
RESET ROLE;

SELECT is(
  (SELECT jsonb_agg(c ->> 'courier_id') FROM jsonb_array_elements(pg_temp.candidates(pg_temp.id('a')) -> 'couriers') c),
  jsonb_build_array(pg_temp.id('cour1')),
  'only the courier on shift is a candidate (off shift and inactive are left out)'
);

SELECT pg_temp.act_as(pg_temp.id('cour2'));
SELECT api.start_shift();
RESET ROLE;

-- Order b goes to courier 2, who then has an open offer.
SELECT pg_temp.order_for('b', pg_temp.id('cust2'), pg_temp.id('addr2'));
SELECT is(pg_temp.offer(pg_temp.id('b'), pg_temp.id('cour2')), 'ok', 'the system offers order b to courier 2');
SELECT is((SELECT state FROM app.orders WHERE id = pg_temp.id('b')), 'offered', 'order b is offered');
SELECT is((SELECT offered_by FROM app.dispatch_offers WHERE order_id = pg_temp.id('b')), NULL::uuid, 'a system offer has no sender');
SELECT is(
  (SELECT actor_role FROM app.order_events WHERE order_id = pg_temp.id('b') AND action = 'offer'),
  'system', 'the offer event is the system''s'
);

SELECT is(
  (SELECT jsonb_agg(c ->> 'courier_id') FROM jsonb_array_elements(pg_temp.candidates(pg_temp.id('a')) -> 'couriers') c),
  jsonb_build_array(pg_temp.id('cour1')),
  'a courier with an open offer is not a candidate'
);
SELECT is(pg_temp.candidates(pg_temp.id('a')) -> 'pick',
  (SELECT jsonb_build_object('lat', extensions.ST_Y(point), 'lng', extensions.ST_X(point)) FROM app.addresses WHERE id = pg_temp.id('addr1')),
  'without a shop the pick point is the door');
SELECT is((pg_temp.candidates(pg_temp.id('a')) ->> 'auto')::boolean, true, 'candidates say the order is automatic');
SELECT is((pg_temp.candidates(pg_temp.id('a')) ->> 'give_up_seconds')::int, 600, 'and when to give up');

SELECT pg_temp.order_for('c', pg_temp.id('cust1'), pg_temp.id('addr1'), true);
SELECT is(pg_temp.candidates(pg_temp.id('c')) -> 'pick', '{"lat": 30.5302, "lng": 31.3301}'::jsonb, 'with a shop the pick point is the shop');

SELECT is(pg_temp.offer(pg_temp.id('a'), pg_temp.id('cour2')), 'PT422 guard_failed:courier_busy', 'a busy courier is refused like the office''s offer');
SELECT is(pg_temp.offer(pg_temp.id('a'), pg_temp.id('cour3')), 'PT422 guard_failed:courier_inactive', 'an inactive courier is refused');
SELECT is(pg_temp.offer(pg_temp.id('b'), pg_temp.id('cour1')), 'PT422 guard_failed:not_approved', 'an order already offered is not offered again');
SELECT pg_temp.cmd(pg_temp.id('admin'), pg_temp.id('adm'), 'start_review');
SELECT pg_temp.cmd(pg_temp.id('admin'), pg_temp.id('adm'), 'approve');
SELECT is(pg_temp.offer(pg_temp.id('adm'), pg_temp.id('cour1')), 'PT422 guard_failed:not_auto', 'the system leaves office orders alone');

-- 3. Offer, expiry, the next courier ------------------------------------------------------------------------

SELECT is(pg_temp.offer(pg_temp.id('a'), pg_temp.id('cour1')), 'ok', 'order a goes to courier 1');
SELECT is(app.expire_offers(now() + interval '2 minutes'), 2, 'both open offers run out');
SELECT is((SELECT state FROM app.orders WHERE id = pg_temp.id('a')), 'approved', 'order a is back to approved');
SELECT is((SELECT jsonb_object_agg(c ->> 'courier_id', c -> 'tried') FROM jsonb_array_elements(pg_temp.candidates(pg_temp.id('a')) -> 'couriers') c),
  jsonb_build_object(pg_temp.id('cour2')::text, false),
  'courier 1 rests a minute after letting it expire');
UPDATE app.dispatch_offers SET responded_at = now() - interval '2 minutes', expires_at = now() - interval '2 minutes'
  WHERE order_id = pg_temp.id('a') AND status IN ('declined', 'expired');
SELECT is(
  (SELECT jsonb_object_agg(c ->> 'courier_id', c -> 'tried') FROM jsonb_array_elements(pg_temp.candidates(pg_temp.id('a')) -> 'couriers') c),
  jsonb_build_object(pg_temp.id('cour1')::text, true, pg_temp.id('cour2')::text, false),
  'courier 1 let it expire and is flagged; courier 2 is free again and not flagged'
);
SELECT is(pg_temp.offer(pg_temp.id('a'), pg_temp.id('cour2')), 'ok', 'the next courier gets it');
SELECT pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('a'), 'decline_offer');
SELECT is((SELECT jsonb_object_agg(c ->> 'courier_id', c -> 'tried') FROM jsonb_array_elements(pg_temp.candidates(pg_temp.id('a')) -> 'couriers') c),
  jsonb_build_object(pg_temp.id('cour1')::text, true),
  'courier 2 rests a minute after declining');
UPDATE app.dispatch_offers SET responded_at = now() - interval '2 minutes', expires_at = now() - interval '2 minutes'
  WHERE order_id = pg_temp.id('a') AND status IN ('declined', 'expired');
SELECT is(
  (SELECT jsonb_object_agg(c ->> 'courier_id', c -> 'tried') FROM jsonb_array_elements(pg_temp.candidates(pg_temp.id('a')) -> 'couriers') c),
  jsonb_build_object(pg_temp.id('cour1')::text, true, pg_temp.id('cour2')::text, true),
  'a decline is flagged too'
);

-- 4. Giving up ---------------------------------------------------------------------------------------------

SELECT is(pg_temp.give_up(pg_temp.id('a')), false, 'no give up before the time');
SELECT is(app.order_approved_at(pg_temp.id('a')),
  (SELECT created_at FROM app.order_events WHERE order_id = pg_temp.id('a') AND action = 'auto_approve'),
  'declines and expiries do not restart the clock');
UPDATE app.order_events SET created_at = now() - interval '11 minutes' WHERE order_id = pg_temp.id('a');
SELECT is(
  (SELECT count(*)::int FROM app.pending_auto_orders() p WHERE p.order_id IN (pg_temp.id('a'), pg_temp.id('b'), pg_temp.id('adm'))),
  2, 'waiting automatic orders are listed, office orders are not'
);
SELECT is(pg_temp.give_up(pg_temp.id('a')), true, 'after the time the system gives up');
SELECT results_eq(
  format($$SELECT state FROM app.orders WHERE id = %L$$, pg_temp.id('a')),
  $$VALUES ('unavailable')$$, 'the order is unavailable'
);
SELECT results_eq(
  format($$SELECT action, actor_role, reason FROM app.order_events WHERE order_id = %L ORDER BY version DESC LIMIT 1$$, pg_temp.id('a')),
  $$VALUES ('give_up', 'system', 'no_courier')$$, 'with reason no_courier, by the system'
);
SELECT is(pg_temp.give_up(pg_temp.id('a')), false, 'giving up twice does nothing');
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((SELECT reason FROM api.order_detail(pg_temp.id('a'))), 'no_courier', 'the customer''s order detail carries the reason');
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT is(
  (SELECT jsonb_agg(e ->> 'action') FROM jsonb_array_elements(api.admin_order_timeline(pg_temp.id('a')) -> 'events') e
   WHERE e ->> 'action' IN ('auto_approve', 'give_up')),
  '["auto_approve", "give_up"]'::jsonb,
  'the dashboard timeline shows the system approval and the give up'
);
RESET ROLE;

-- 5. The price answer and paid cancels -----------------------------------------------------------------------

-- Orders d, e and f for customer 1 before any fine. b and c are cleared away first.
SELECT pg_temp.cmd(pg_temp.id('cust2'), pg_temp.id('b'), 'cancel');
SELECT pg_temp.cmd(pg_temp.id('cust1'), pg_temp.id('c'), 'cancel');
SELECT pg_temp.order_for('d', pg_temp.id('cust1'), pg_temp.id('addr1'));
SELECT pg_temp.order_for('e', pg_temp.id('cust1'), pg_temp.id('addr1'));
SELECT pg_temp.order_for('f', pg_temp.id('cust1'), pg_temp.id('addr1'));
SELECT is(pg_temp.offer(pg_temp.id('d'), pg_temp.id('cour1')), 'ok', 'order d goes to courier 1');
SELECT is(pg_temp.offer(pg_temp.id('e'), pg_temp.id('cour2')), 'ok', 'order e goes to courier 2');
SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('d'), 'accept_offer');
SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('d'), 'arrive_at_source');
SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('d'), 'enter_price', '{"quoted_price_piastres": 18000}');
SELECT pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('e'), 'accept_offer');
SELECT pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('e'), 'arrive_at_source');
SELECT pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('e'), 'enter_price', '{"quoted_price_piastres": 9000}');
SELECT is(jsonb_array_length(pg_temp.candidates(pg_temp.id('f')) -> 'couriers'), 0, 'couriers carrying an order are not candidates');

SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((SELECT cancel_costs_fee FROM api.order_detail(pg_temp.id('d'))), false, 'the first paid cancel of the day costs nothing');
SELECT is((SELECT 'reject_price' = ANY(allowed_actions) FROM api.order_detail(pg_temp.id('d'))), true, 'the customer may refuse the price');
RESET ROLE;

SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'approve_price')$$, pg_temp.id('cour1'), pg_temp.id('d'))),
  'PT400 invalid_payload:by', 'the courier must say the answer came by phone'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'reject_price', '{"by":"phone"}')$$, pg_temp.id('cust1'), pg_temp.id('d'))),
  'PT400 invalid_payload:by', 'the customer answers in the app, without by'
);
RESET ROLE;
SELECT is((pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('d'), 'approve_price', '{"by":"phone"}')) ->> 'approved_price_piastres',
  '18000', 'the courier records the customer''s yes from the phone');
SELECT results_eq(
  format($$SELECT actor_role, actor_id, payload FROM app.order_events WHERE order_id = %L AND action = 'approve_price'$$, pg_temp.id('d')),
  format($$VALUES ('courier', %L::uuid, '{"by":"phone"}'::jsonb)$$, pg_temp.id('cour1')),
  'the history keeps who recorded it and how'
);

INSERT INTO pg_temp.ctx VALUES ('d_res', (pg_temp.cmd(pg_temp.id('cust1'), pg_temp.id('d'), 'reject_price'))::text);
SELECT is((SELECT v::jsonb ->> 'state' FROM pg_temp.ctx WHERE k = 'd_res'), 'cancelled', 'the customer''s refusal cancels the order');
SELECT is((SELECT reason FROM app.order_events WHERE order_id = pg_temp.id('d') AND action = 'reject_price'), 'price_refused', 'with reason price_refused');
SELECT is((SELECT count(*)::int FROM app.customer_fines WHERE customer_id = pg_temp.id('cust1')), 0, 'the first paid cancel makes no fine');

-- Buying needs the agreed price, even within the budget; a new price needs a new agreement.
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'mark_purchased', %L)$$, pg_temp.id('cour2'), pg_temp.id('e'),
    jsonb_build_object('receipt_attachment_path', 'orders/' || pg_temp.id('e') || '/r.jpg')::text)),
  'PT422 guard_failed:price_not_approved', 'nothing is bought before the price is agreed, even within the budget'
);
RESET ROLE;
SELECT is((pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('e'), 'approve_price', '{"by":"whatsapp"}')) ->> 'approved_price_piastres',
  '9000', 'an agreement on WhatsApp is recorded too');
SELECT pg_temp.act_as(pg_temp.id('cour2'));
SELECT is((SELECT 'mark_purchased' = ANY(allowed_actions) FROM api.courier_current_order), true, 'once agreed the courier may buy');
RESET ROLE;
SELECT pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('e'), 'enter_price', '{"quoted_price_piastres": 9500}');
SELECT pg_temp.act_as(pg_temp.id('cour2'));
SELECT is((SELECT 'mark_purchased' = ANY(allowed_actions) FROM api.courier_current_order), false, 'a new price needs a new agreement');
RESET ROLE;

SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((SELECT cancel_costs_fee FROM api.order_detail(pg_temp.id('e'))), true, 'now a cancel or refusal would cost the fee');
SELECT is((SELECT cancel_costs_fee FROM api.order_detail(pg_temp.id('f'))), false, 'but not on an order still looking for a courier');
RESET ROLE;

INSERT INTO pg_temp.ctx VALUES ('e_res', (pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('e'), 'reject_price', '{"by":"phone"}'))::text);
SELECT is((SELECT v::jsonb ->> 'state' FROM pg_temp.ctx WHERE k = 'e_res'), 'cancelled', 'the courier records the customer''s no from the phone');
SELECT is((SELECT v::jsonb -> 'fine' FROM pg_temp.ctx WHERE k = 'e_res'), '{"amount_piastres": 1500, "status": "due"}'::jsonb,
  'the second paid cancel makes a fine of the delivery fee');
SELECT is(
  (SELECT (o.payload ->> 'fine_piastres')::bigint FROM app.outbox o JOIN app.order_events e ON e.id = o.event_id
   WHERE e.order_id = pg_temp.id('e') AND e.action = 'reject_price'),
  1500::bigint, 'the outbox carries the fine for the notices'
);

-- An early cancel never costs, however many paid cancels came before.
SELECT pg_temp.cmd(pg_temp.id('cust1'), pg_temp.id('f'), 'cancel');
SELECT is((SELECT count(*)::int FROM app.customer_fines WHERE order_id = pg_temp.id('f')), 0, 'a cancel before the shop makes no fine');

-- 6. The fine: seen by the customer, collected by the order's courier ----------------------------------------

SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT is(
  (api.admin_order_timeline(pg_temp.id('e')) -> 'order') - ARRAY['id', 'code', 'state', 'request_text', 'purchase_place_text',
    'customer_name', 'customer_phone', 'courier_name', 'address', 'budget_piastres', 'delivery_fee_piastres',
    'quoted_price_piastres', 'approved_price_piastres', 'amount_due_piastres', 'collected_piastres', 'payment_method',
    'created_at', 'fine', 'drop_moved'],
  jsonb_build_object('customer_id', pg_temp.id('cust1'), 'customer_blocked', false),
  'the dashboard timeline names the customer and whether they are blocked'
);
SELECT is(
  (api.admin_order_timeline(pg_temp.id('e')) -> 'order' -> 'fine') - 'id',
  '{"amount_piastres": 1500, "status": "due"}'::jsonb, 'and the order''s fine'
);
SELECT is(
  (SELECT e -> 'payload' FROM jsonb_array_elements(api.admin_order_timeline(pg_temp.id('e')) -> 'events') e
   WHERE e ->> 'action' = 'reject_price'),
  '{"by": "phone"}'::jsonb, 'and each event''s payload'
);
RESET ROLE;

SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is(
  pg_temp.err($$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'x', 5000, 'cash')$$),
  'ok', 'a due fine alone does not block new orders: the office decides'
);
SELECT is(api.my_fines() -> 'due' -> 0 ->> 'order_id', pg_temp.id('e')::text, 'the customer sees the due fine');
SELECT is((api.my_fines() -> 'due' -> 0 ->> 'amount_piastres')::bigint, 1500::bigint, 'with its amount');
SELECT is((SELECT fine FROM api.order_detail(pg_temp.id('e'))), '{"amount_piastres": 1500, "status": "due"}'::jsonb, 'the order detail shows it');
SELECT is((SELECT fine FROM api.order_detail(pg_temp.id('d'))), NULL::jsonb, 'an order without a fine shows null');
SELECT is(pg_temp.err($$SELECT api.courier_fines()$$), 'PT403 transition_not_allowed', 'a customer cannot read courier fines');
RESET ROLE;

SELECT pg_temp.act_as(pg_temp.id('cour1'));
SELECT is(jsonb_array_length(api.courier_fines() -> 'due'), 0, 'courier 1 has no fine to collect');
SELECT is(pg_temp.err(format('SELECT api.courier_collect_fine(%L)', pg_temp.id('e'))), 'PT404 not_found', 'another courier cannot collect it');
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('cour2'));
SELECT is(api.courier_fines() -> 'due' -> 0 ->> 'order_id', pg_temp.id('e')::text, 'the order''s courier sees the fine to collect');
SELECT is(api.courier_collect_fine(pg_temp.id('e')), '{"status": "paid"}'::jsonb, 'the order''s courier records it paid');
SELECT is(pg_temp.err(format('SELECT api.courier_collect_fine(%L)', pg_temp.id('e'))), 'PT422 guard_failed:fine_not_due', 'only a due fine');
RESET ROLE;
SELECT results_eq(
  format($$SELECT status, settled_role, settled_by FROM app.customer_fines WHERE order_id = %L$$, pg_temp.id('e')),
  format($$VALUES ('paid', 'courier', %L::uuid)$$, pg_temp.id('cour2')),
  'the fine keeps who settled it'
);
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is(
  pg_temp.err($$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'x', 5000, 'cash')$$),
  'ok', 'the customer still orders after the fine is paid'
);
RESET ROLE;

-- 7. The office: fines of its own city, and blocking ---------------------------------------------------------

DO $$
DECLARE
  v_city2 uuid := '10000000-0000-4000-8000-000000000002';
  v_zone2 uuid := '10000000-0000-4000-8000-000000000021';
  v_cust2 uuid := '30000000-0000-4000-8000-000000000092';
  v_addr2 uuid := '40000000-0000-4000-8000-000000000091';
  v_order uuid;
BEGIN
  INSERT INTO app.cities (id, name, slug, bounds, active)
  VALUES (v_city2, 'Second City Box', 'second-city', extensions.ST_SetSRID(extensions.ST_MakePolygon(
    extensions.ST_GeomFromText('LINESTRING(30.70 28.05, 30.80 28.05, 30.80 28.15, 30.70 28.15, 30.70 28.05)')), 4326), true);
  INSERT INTO app.settings (city_id, max_order_piastres, first_order_max_piastres, offer_timeout_seconds, enabled_payment_methods)
  VALUES (v_city2, 50000, 20000, 45, ARRAY['cash']::text[]);
  INSERT INTO app.zones (id, city_id, name, geom, delivery_fee_piastres, active)
  VALUES (v_zone2, v_city2, 'Second Zone', extensions.ST_SetSRID(extensions.ST_MakePolygon(
    extensions.ST_GeomFromText('LINESTRING(30.72 28.07, 30.78 28.07, 30.78 28.13, 30.72 28.13, 30.72 28.07)')), 4326), 1500, true);
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, phone, phone_confirmed_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES (v_cust2, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'cust_c2@dev.local',
    '201000000092', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Customer"}', now(), now());
  UPDATE app.profiles SET city_id = v_city2 WHERE id = v_cust2;
  INSERT INTO app.addresses (id, city_id, customer_id, point, street)
  VALUES (v_addr2, v_city2, v_cust2, extensions.ST_SetSRID(extensions.ST_MakePoint(30.75, 28.10), 4326), 'City2 Main St');
  INSERT INTO app.orders (city_id, state, customer_id, address_id, zone_id, request_text, budget_piastres,
    delivery_fee_piastres, payment_method, settings_snapshot)
  VALUES (v_city2, 'cancelled', v_cust2, v_addr2, v_zone2, 'City2 order', 7000, 1500, 'cash', '{}'::jsonb)
  RETURNING id INTO v_order;
  INSERT INTO app.customer_fines (id, city_id, customer_id, order_id, amount_piastres)
  VALUES ('70000000-0000-4000-8000-000000000002', v_city2, v_cust2, v_order, 1500);
  INSERT INTO app.customer_fines (id, city_id, customer_id, order_id, amount_piastres)
  VALUES ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000012', (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'b'), 1500);
END $$;

SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT is(
  (SELECT jsonb_agg(f ->> 'id') FROM jsonb_array_elements(api.admin_fines('due') -> 'fines') f),
  '["70000000-0000-4000-8000-000000000001"]'::jsonb,
  'the office lists the due fines of its own city only'
);
SELECT is(
  (SELECT count(*)::int FROM jsonb_array_elements(api.admin_fines('all') -> 'fines')), 2,
  'all: the paid one and the due one'
);
SELECT is(pg_temp.err($$SELECT api.admin_fines('x')$$), 'PT400 invalid_payload:status', 'an unknown status is refused');
SELECT is(pg_temp.err($$SELECT api.admin_settle_fine('70000000-0000-4000-8000-000000000002', 'paid')$$), 'PT404 not_found',
  'another city''s fine cannot be settled');
SELECT is(api.admin_settle_fine('70000000-0000-4000-8000-000000000001', 'forgiven') ->> 'status', 'forgiven', 'the office forgives a fine');
SELECT is(pg_temp.err($$SELECT api.admin_settle_fine('70000000-0000-4000-8000-000000000001', 'paid')$$),
  'PT422 guard_failed:fine_not_due', 'a settled fine stays settled');
SELECT is(api.admin_block_customer('30000000-0000-4000-8000-000000000012', true), '{"blocked": true}'::jsonb, 'the office blocks a customer');
SELECT is(pg_temp.err($$SELECT api.admin_block_customer('30000000-0000-4000-8000-000000000092', true)$$), 'PT404 not_found',
  'not a customer of another city');
RESET ROLE;

SELECT pg_temp.act_as(pg_temp.id('cust2'));
SELECT is(
  pg_temp.err($$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000003', 'x', 5000, 'cash')$$),
  'PT422 guard_failed:blocked', 'a blocked customer cannot order'
);
SELECT is(pg_temp.err($$SELECT api.admin_fines('due')$$), 'PT403 transition_not_allowed', 'a customer cannot read the office''s fines');
RESET ROLE;

SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT api.admin_block_customer('30000000-0000-4000-8000-000000000012', false);
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('cust2'));
SELECT is(
  pg_temp.err($$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000003', 'x', 5000, 'cash')$$),
  'ok', 'let back in, the customer orders again'
);
RESET ROLE;

-- 8. Who may call the Worker's functions -----------------------------------------------------------------------

SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname IN ('app', 'api')
     AND p.proname IN ('dispatch_candidates', 'system_offer', 'system_give_up', 'pending_auto_orders')
     AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))),
  0, 'the dispatch functions are for the service role only'
);

SELECT * FROM finish();
ROLLBACK;
