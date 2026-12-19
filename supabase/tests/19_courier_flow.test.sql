BEGIN;
SELECT plan(67);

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
CREATE FUNCTION pg_temp.order_for(p_key text, p_customer uuid, p_address uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_res jsonb;
BEGIN
  PERFORM pg_temp.act_as(p_customer);
  v_res := api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', p_address, 'طلب ' || p_key, 8000, 'cash');
  EXECUTE 'RESET ROLE';
  INSERT INTO pg_temp.ctx VALUES (p_key, v_res->>'id');
  RETURN v_res;
END;
$$;

-- The order is offered to the courier by the system, accepted, and the courier arrives at the shop.
CREATE FUNCTION pg_temp.to_source(p_key text, p_courier uuid, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_order uuid;
BEGIN
  PERFORM pg_temp.order_for(p_key, pg_temp.id('cust1'), pg_temp.id('addr1'));
  v_order := pg_temp.id(p_key);
  EXECUTE 'SET LOCAL ROLE service_role';
  PERFORM app.system_offer(v_order, p_courier);
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.cmd(p_courier, pg_temp.id(p_key), 'accept_offer');
  PERFORM pg_temp.cmd(p_courier, pg_temp.id(p_key), 'arrive_at_source', p_payload);
END;
$$;

INSERT INTO pg_temp.ctx VALUES
  ('cust1', '30000000-0000-4000-8000-000000000011'),
  ('cust2', '30000000-0000-4000-8000-000000000012'),
  ('addr1', '40000000-0000-4000-8000-000000000001'),
  ('cour1', '30000000-0000-4000-8000-000000000021'),
  ('cour2', '30000000-0000-4000-8000-000000000022'),
  ('admin', '30000000-0000-4000-8000-000000000001'),
  ('shop', 'a0000000-0000-4000-8000-000000000001'),
  ('shop_off', 'a0000000-0000-4000-8000-000000000002');

UPDATE app.settings SET open_minute = NULL, close_minute = NULL;

INSERT INTO app.shops (id, city_id, name, category, point, active) VALUES
  (pg_temp.id('shop'), '10000000-0000-4000-8000-000000000001', 'مخبز الأمل', 'bakery',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3320, 30.5210), 4326), true),
  (pg_temp.id('shop_off'), '10000000-0000-4000-8000-000000000001', 'محل واقف', 'grocery',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3330, 30.5220), 4326), false);

SELECT pg_temp.act_as(pg_temp.id('cour1'));
SELECT api.start_shift();
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('cour2'));
SELECT api.start_shift();
RESET ROLE;

-- 1. Arriving far from the shop ------------------------------------------------------------------------------

SELECT pg_temp.to_source('a', pg_temp.id('cour1'),
  '{"far_reason":"المحل مش على الدبوس","lat":30.5201,"lng":31.3301}');
SELECT is((SELECT state FROM app.orders WHERE id = pg_temp.id('a')), 'at_source', 'arriving far still moves the order to the shop');
SELECT results_eq(
  format($$SELECT kind, note, round(extensions.ST_Y(point)::numeric, 4), round(extensions.ST_X(point)::numeric, 4) FROM app.order_flags WHERE order_id = %L$$, pg_temp.id('a')),
  $$VALUES ('far_from_shop', 'المحل مش على الدبوس', 30.5201, 31.3301)$$,
  'far_reason stores a far_from_shop flag with the position'
);
SELECT pg_temp.to_source('plain', pg_temp.id('cour2'), '{"lat":30.5201,"lng":31.3301}');
SELECT is((SELECT count(*)::int FROM app.order_flags WHERE order_id = pg_temp.id('plain')), 0, 'a position without far_reason makes no flag');
SELECT pg_temp.cmd(pg_temp.id('cust1'), pg_temp.id('plain'), 'cancel');

-- 2. Problems that keep the state -----------------------------------------------------------------------------

SELECT is(
  (pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'report_problem', '{"kind":"shop_closed","note":"المحل مقفول"}')) ->> 'state',
  'at_source', 'a reported problem does not change the state'
);
SELECT is((SELECT version FROM app.orders WHERE id = pg_temp.id('a')), 6, 'but it is a new version with its own event');
SELECT is((SELECT count(*)::int FROM app.order_events WHERE order_id = pg_temp.id('a') AND action = 'report_problem'), 1, 'the event is written');
SELECT is(
  (SELECT count(*)::int FROM app.outbox WHERE order_id = pg_temp.id('a') AND payload ->> 'flag_kind' = 'shop_closed'),
  1, 'and an outbox row tells the office which problem'
);
SELECT is((SELECT count(*)::int FROM app.order_flags WHERE order_id = pg_temp.id('a') AND resolved_at IS NULL), 2, 'both flags are open');
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'report_problem', '{"kind":"stolen"}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT400 invalid_payload:kind', 'an unknown kind is refused'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'report_problem', '{"kind":"other"}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'ok', 'any known kind is accepted'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'report_problem', '{"kind":"other","photo_path":"orders/x/y.jpg"}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT400 invalid_payload:photo_path', 'a photo of another order is refused'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'report_problem', '{"kind":"other","extra":1}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT400 invalid_payload:extra', 'unknown payload keys are refused'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'report_problem', '{"kind":"other"}')$$, pg_temp.id('cour2'), pg_temp.id('a'))),
  'PT404 not_found', 'another courier cannot report on the order'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'report_problem', '{"kind":"other"}')$$, pg_temp.id('cust1'), pg_temp.id('a'))),
  'PT403 transition_not_allowed', 'the customer cannot report a courier problem'
);

-- 3. Choosing the shop -----------------------------------------------------------------------------------------

SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'set_purchase_shop', jsonb_build_object('shop_id', pg_temp.id('shop')));
SELECT results_eq(
  format($$SELECT shop_id, purchase_place_text, extensions.ST_Equals(purchase_point, (SELECT point FROM app.shops WHERE id = %L)) FROM app.orders WHERE id = %L$$,
    pg_temp.id('shop'), pg_temp.id('a')),
  format($$VALUES (%L::uuid, 'مخبز الأمل', true)$$, pg_temp.id('shop')),
  'the shop becomes the order''s purchase point and place'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'set_purchase_shop', %L)$$, pg_temp.id('cour1'), pg_temp.id('a'),
    jsonb_build_object('shop_id', pg_temp.id('shop_off'))::text)),
  'PT422 guard_failed:shop_unavailable', 'a turned-off shop is refused'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'set_purchase_shop', %L)$$, pg_temp.id('cour1'), pg_temp.id('a'),
    jsonb_build_object('shop_id', gen_random_uuid())::text)),
  'PT422 guard_failed:shop_unavailable', 'an unknown shop is refused'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'set_purchase_shop', '{"shop_id":"nope"}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT400 invalid_payload:shop_id', 'a shop id that is not an id is refused'
);
SELECT is(
  (SELECT count(*)::int FROM app.order_flags WHERE order_id = pg_temp.id('a')), 3,
  'choosing a shop raises no flag');

-- 4. Buying without a receipt -----------------------------------------------------------------------------------

SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'enter_price', '{"quoted_price_piastres":5000}');
SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'approve_price', '{"by":"phone"}');
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'mark_purchased')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT422 guard_failed:receipt_required', 'a receipt or a photo of the goods is required');
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'mark_purchased', %L)$$, pg_temp.id('cour1'), pg_temp.id('a'),
    jsonb_build_object('goods_photo_path', 'orders/' || pg_temp.id('a') || '/g.jpg',
                       'receipt_attachment_path', 'orders/' || pg_temp.id('a') || '/r.jpg')::text)),
  'PT400 invalid_payload:goods_photo_path', 'both a receipt and a goods photo is refused'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'mark_purchased', '{"goods_photo_path":"orders/x/g.jpg"}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT400 invalid_payload:goods_photo_path', 'a photo of another order is refused'
);
SELECT is(
  (pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'mark_purchased',
    jsonb_build_object('goods_photo_path', 'orders/' || pg_temp.id('a') || '/g.jpg'))) ->> 'state',
  'purchased', 'a photo of the goods stands in for the receipt'
);
SELECT results_eq(
  format($$SELECT kind, photo_path FROM app.order_flags WHERE order_id = %L AND kind = 'no_receipt'$$, pg_temp.id('a')),
  format($$VALUES ('no_receipt', %L)$$, 'orders/' || pg_temp.id('a') || '/g.jpg'),
  'and a no_receipt flag keeps the photo'
);
SELECT is((SELECT count(*)::int FROM app.order_attachments WHERE order_id = pg_temp.id('a') AND kind = 'receipt'), 1, 'the photo is stored as the order''s receipt');

-- 5. Moving the drop point ---------------------------------------------------------------------------------------

SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'move_drop', '{"lat":29.0,"lng":31.33}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT422 guard_failed:outside_city', 'the drop point stays inside the town'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'move_drop', '{"lat":30.5}')$$, pg_temp.id('cour1'), pg_temp.id('a'))),
  'PT400 invalid_payload:lng', 'both coordinates are needed'
);
SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'move_drop', '{"lat":30.50,"lng":31.35}');
SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'move_drop', '{"lat":30.51,"lng":31.36}');
SELECT is(
  (SELECT extensions.ST_Equals(o.original_drop_point, a.point) FROM app.orders o JOIN app.addresses a ON a.id = o.address_id WHERE o.id = pg_temp.id('a')),
  true, 'the first place is kept, also after a second move'
);
SELECT is(
  (SELECT round(extensions.ST_Y(drop_point)::numeric, 2) FROM app.orders WHERE id = pg_temp.id('a')), 30.51,
  'the order points at the latest place'
);
SELECT is(
  (SELECT round(extensions.ST_Y(point)::numeric, 4) FROM app.addresses WHERE id = pg_temp.id('addr1')) <> 30.51, true,
  'the customer''s saved address is left alone'
);
SELECT is((SELECT count(*)::int FROM app.order_flags WHERE order_id = pg_temp.id('a') AND kind = 'address_changed'), 2, 'every move is flagged');
SELECT pg_temp.act_as(pg_temp.id('cour1'));
SELECT is((SELECT round(extensions.ST_Y(address_point)::numeric, 2) FROM api.courier_current_order), 30.51, 'the courier''s order shows the moved place');
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((SELECT round(extensions.ST_Y(address_point)::numeric, 2) FROM api.order_detail(pg_temp.id('a'))), 30.51, 'the customer''s order shows it too');
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT is((SELECT round(address_lat::numeric, 2) FROM api.admin_order_queue WHERE id = pg_temp.id('a')), 30.51, 'and so does the live queue');
SELECT is((SELECT jsonb_array_length(open_flags) FROM api.admin_order_queue WHERE id = pg_temp.id('a')), 6, 'which lists the open flags');
SELECT is(
  (SELECT jsonb_array_length(api.admin_order_timeline(pg_temp.id('a')) -> 'flags')), 6, 'the timeline lists every flag');
SELECT is(
  (api.admin_order_timeline(pg_temp.id('a')) -> 'flags' -> 0 ->> 'kind'), 'far_from_shop', 'oldest first');
RESET ROLE;

-- 6. Delivering ----------------------------------------------------------------------------------------------------

SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'start_delivery');
SELECT pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'arrive_at_customer');
SELECT is(
  (pg_temp.cmd(pg_temp.id('cour1'), pg_temp.id('a'), 'mark_delivered',
    (SELECT jsonb_build_object('collected_piastres', amount_due_piastres, 'lat', 30.5105, 'lng', 31.3605)
     FROM app.orders WHERE id = pg_temp.id('a')))) ->> 'state',
  'delivered', 'the order is delivered'
);
SELECT is(
  (SELECT round(extensions.ST_Y(delivered_point)::numeric, 4) FROM app.orders WHERE id = pg_temp.id('a')), 30.5105,
  'where the courier stood is saved'
);

-- 7. The customer did not receive it -------------------------------------------------------------------------------

SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((SELECT 'report_not_received' = ANY(allowed_actions) FROM api.order_detail(pg_temp.id('a'))), true, 'the customer may say it did not arrive');
RESET ROLE;
UPDATE app.order_events SET created_at = now() - interval '25 hours' WHERE order_id = pg_temp.id('a') AND to_state = 'delivered';
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((SELECT 'report_not_received' = ANY(allowed_actions) FROM api.order_detail(pg_temp.id('a'))), false, 'not after 24 hours');
SELECT is(
  pg_temp.err(format($$SELECT api.customer_not_received(%L)$$, pg_temp.id('a'))),
  'PT422 guard_failed:too_late', 'and the route refuses it'
);
RESET ROLE;
UPDATE app.order_events SET created_at = now() - interval '1 hour' WHERE order_id = pg_temp.id('a') AND to_state = 'delivered';
SELECT pg_temp.act_as(pg_temp.id('cust2'));
SELECT is(
  pg_temp.err(format($$SELECT api.customer_not_received(%L)$$, pg_temp.id('a'))),
  'PT404 not_found', 'another customer cannot report it'
);
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((api.customer_not_received(pg_temp.id('a'), 'ما وصلنيش حاجة')) ->> 'state', 'delivered', 'the customer''s report keeps the order delivered');
RESET ROLE;
SELECT results_eq(
  format($$SELECT kind, note FROM app.order_flags WHERE order_id = %L AND kind = 'not_received'$$, pg_temp.id('a')),
  $$VALUES ('not_received', 'ما وصلنيش حاجة')$$, 'and raises a not_received flag with the note'
);
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is(
  pg_temp.err(format($$SELECT api.customer_not_received(%L)$$, pg_temp.id('a'))),
  'PT422 guard_failed:already_reported', 'only once'
);
SELECT is((SELECT 'report_not_received' = ANY(allowed_actions) FROM api.order_detail(pg_temp.id('a'))), false, 'and the action is gone');
RESET ROLE;
SELECT pg_temp.order_for('open', pg_temp.id('cust1'), pg_temp.id('addr1'));
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is(
  pg_temp.err(format($$SELECT api.customer_not_received(%L)$$, pg_temp.id('open'))),
  'PT403 transition_not_allowed', 'an order that is not delivered cannot be reported'
);
RESET ROLE;

-- 8. The office resolves a flag ---------------------------------------------------------------------------------------

INSERT INTO pg_temp.ctx SELECT 'flag_far', id::text FROM app.order_flags WHERE order_id = pg_temp.id('a') AND kind = 'far_from_shop';
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is(
  pg_temp.err(format($$SELECT api.admin_resolve_flag(%L)$$, pg_temp.id('flag_far'))),
  'PT403 transition_not_allowed', 'a customer cannot resolve flags'
);
RESET ROLE;
SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT is(
  (api.admin_resolve_flag(pg_temp.id('flag_far')) ->> 'resolved_at') IS NOT NULL,
  true, 'the office resolves a flag'
);
RESET ROLE;
SELECT is(
  (SELECT resolved_by FROM app.order_flags WHERE order_id = pg_temp.id('a') AND kind = 'far_from_shop'),
  pg_temp.id('admin'), 'by the admin'
);
CREATE TEMP TABLE pg_temp.resolved AS SELECT resolved_at FROM app.order_flags WHERE order_id = pg_temp.id('a') AND kind = 'far_from_shop';
SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT api.admin_resolve_flag(pg_temp.id('flag_far'));
RESET ROLE;
SELECT is(
  (SELECT resolved_at FROM app.order_flags WHERE order_id = pg_temp.id('a') AND kind = 'far_from_shop'),
  (SELECT resolved_at FROM pg_temp.resolved), 'resolving again changes nothing'
);
SELECT pg_temp.act_as(pg_temp.id('admin'));
SELECT is(
  (SELECT jsonb_array_length(api.admin_order_timeline(pg_temp.id('a')) -> 'flags')), 7,
  'the timeline keeps resolved flags (and the not-received one)'
);
RESET ROLE;

-- 9. The customer does not answer the price ----------------------------------------------------------------------------

SELECT pg_temp.to_source('n', pg_temp.id('cour2'));
SELECT pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('n'), 'enter_price', '{"quoted_price_piastres":4000}');
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'reject_price', '{"by":"no_answer"}')$$, pg_temp.id('cour2'), pg_temp.id('n'))),
  'PT422 guard_failed:too_soon', 'the courier cannot give up on the price at once'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'approve_price', '{"by":"no_answer"}')$$, pg_temp.id('cour2'), pg_temp.id('n'))),
  'PT400 invalid_payload:by', 'no_answer is only for a refusal'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'reject_price', '{"by":"no_answer"}')$$, pg_temp.id('cust1'), pg_temp.id('n'))),
  'PT400 invalid_payload:by', 'and only for the courier'
);
UPDATE app.order_events SET created_at = now() - interval '6 minutes' WHERE order_id = pg_temp.id('n') AND action = 'enter_price';
SELECT is(
  (pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('n'), 'reject_price', '{"by":"no_answer"}')) ->> 'state',
  'cancelled', 'after five minutes the courier closes it as unanswered'
);
SELECT is((SELECT kind FROM app.order_flags WHERE order_id = pg_temp.id('n')), 'no_answer', 'and a no_answer flag is raised');

-- An answered price cannot be closed as unanswered.
SELECT pg_temp.to_source('p', pg_temp.id('cour2'));
SELECT pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('p'), 'enter_price', '{"quoted_price_piastres":4000}');
SELECT pg_temp.cmd(pg_temp.id('cust1'), pg_temp.id('p'), 'approve_price');
UPDATE app.order_events SET created_at = now() - interval '6 minutes' WHERE order_id = pg_temp.id('p') AND action = 'enter_price';
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'reject_price', '{"by":"no_answer"}')$$, pg_temp.id('cour2'), pg_temp.id('p'))),
  'PT422 guard_failed:price_answered', 'after the customer agreed, no_answer is refused'
);
SELECT is((SELECT state FROM app.orders WHERE id = pg_temp.id('p')), 'price_pending', 'and the order stays as it was');
SELECT pg_temp.cmd(pg_temp.id('cust1'), pg_temp.id('p'), 'cancel');

-- 10. The shop cannot fill the order -------------------------------------------------------------------------------------

SELECT pg_temp.to_source('u', pg_temp.id('cour2'));
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'close_unavailable')$$, pg_temp.id('cour2'), pg_temp.id('u'))),
  'PT422 guard_failed:reason_required', 'closing needs a reason'
);
SELECT is(
  pg_temp.err(format($$SELECT pg_temp.cmd(%L, %L, 'close_unavailable', '{"reason":"bored"}')$$, pg_temp.id('cour2'), pg_temp.id('u'))),
  'PT400 invalid_payload:reason', 'only shop_closed or item_missing'
);
SELECT is(
  (pg_temp.cmd(pg_temp.id('cour2'), pg_temp.id('u'), 'close_unavailable', '{"reason":"item_missing","note":"خلص"}')) ->> 'state',
  'unavailable', 'the courier closes the order'
);
SELECT results_eq(
  format($$SELECT kind, note FROM app.order_flags WHERE order_id = %L$$, pg_temp.id('u')),
  $$VALUES ('item_missing', 'خلص')$$, 'with a flag that says why'
);
SELECT is((SELECT count(*)::int FROM app.customer_fines WHERE order_id = pg_temp.id('u')), 0, 'the customer owes nothing');
SELECT pg_temp.act_as(pg_temp.id('cust1'));
SELECT is((SELECT reason FROM api.order_detail(pg_temp.id('u'))), 'item_missing', 'and reads the reason');
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM app.orders WHERE courier_id = pg_temp.id('cour2') AND app.is_active_order_state(state)), 0,
  'the courier is free for the next order');

SELECT * FROM finish();
ROLLBACK;
