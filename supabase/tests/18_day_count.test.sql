BEGIN;
SELECT plan(58);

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

-- An order of today in the first city, written straight to the table, so the share rule in force now is kept on it.
CREATE FUNCTION pg_temp.mk(
  p_key text, p_state text, p_courier uuid, p_minutes int, p_fee bigint,
  p_price bigint DEFAULT NULL, p_collected bigint DEFAULT NULL, p_day_back int DEFAULT 0
)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO app.orders (
    city_id, state, customer_id, courier_id, address_id, zone_id, request_text,
    budget_piastres, delivery_fee_piastres, quoted_price_piastres, approved_price_piastres,
    amount_due_piastres, collected_piastres, payment_method, settings_snapshot, created_at, updated_at
  )
  VALUES (
    '10000000-0000-4000-8000-000000000001', p_state, '30000000-0000-4000-8000-000000000011', p_courier,
    '40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000011', 'طلب ' || p_key,
    20000, p_fee, p_price, p_price, CASE WHEN p_price IS NULL THEN NULL ELSE p_price + p_fee END, p_collected,
    'cash', '{}'::jsonb,
    app.cairo_day_start(p_day_back) + make_interval(mins => p_minutes),
    app.cairo_day_start(p_day_back) + make_interval(mins => p_minutes)
  )
  RETURNING id INTO v_id;
  INSERT INTO pg_temp.ctx VALUES (p_key, v_id::text);
  RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.ev(
  p_key text, p_version int, p_action text, p_from text, p_to text, p_role text,
  p_reason text DEFAULT NULL, p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO app.order_events (city_id, order_id, version, action, from_state, to_state, actor_role, reason, payload)
  VALUES ('10000000-0000-4000-8000-000000000001', pg_temp.id(p_key), p_version, p_action, p_from, p_to, p_role,
          p_reason, p_payload);
$$;

CREATE FUNCTION pg_temp.receipt(p_key text)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO app.order_attachments (city_id, order_id, uploaded_by, storage_path, kind)
  VALUES ('10000000-0000-4000-8000-000000000001', pg_temp.id(p_key), '30000000-0000-4000-8000-000000000021',
          'orders/' || pg_temp.id(p_key) || '/receipt.jpg', 'receipt');
$$;

-- The day count as admin 1 sees it now.
CREATE FUNCTION pg_temp.dc(p_day date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM pg_temp.act_as('30000000-0000-4000-8000-000000000001');
  v := api.admin_day_count(p_day);
  RESET ROLE;
  RETURN v;
END;
$$;

-- The codes of one review group, in order.
CREATE FUNCTION pg_temp.grp(p_doc jsonb, p_group text)
RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(c.k ORDER BY i.n), ARRAY[]::text[])
  FROM jsonb_array_elements(p_doc -> 'review') g,
       jsonb_array_elements(g -> 'items') WITH ORDINALITY i(item, n)
  JOIN pg_temp.ctx c ON c.v = i.item ->> 'order_id'
  WHERE g ->> 'group' = p_group;
$$;

CREATE FUNCTION pg_temp.courier(p_doc jsonb, p_id uuid)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT c FROM jsonb_array_elements(p_doc -> 'couriers') c WHERE c ->> 'courier_id' = p_id::text;
$$;

-- An empty slate; other tests' leftovers would change every count.
DELETE FROM app.orders;
UPDATE app.settings SET open_minute = NULL, close_minute = NULL;

-- A second city with its own admin and courier.
DO $$
DECLARE
  v_city2 uuid := '10000000-0000-4000-8000-000000000002';
  v_admin2 uuid := '30000000-0000-4000-8000-000000000091';
  v_cour2 uuid := '30000000-0000-4000-8000-000000000093';
BEGIN
  INSERT INTO app.cities (id, name, slug, bounds, active)
  VALUES (v_city2, 'Second City Box', 'second-city', extensions.ST_SetSRID(extensions.ST_MakePolygon(
    extensions.ST_GeomFromText('LINESTRING(30.70 28.05, 30.80 28.05, 30.80 28.15, 30.70 28.15, 30.70 28.05)')), 4326), true);
  INSERT INTO app.settings (city_id, max_order_piastres, first_order_max_piastres, offer_timeout_seconds, enabled_payment_methods)
  VALUES (v_city2, 50000, 20000, 45, ARRAY['cash']::text[]);
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, phone, phone_confirmed_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (v_admin2, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin_c2@dev.local', '201000000091', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Admin"}', now(), now()),
    (v_cour2, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'cour_c2@dev.local', '201000000093', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Courier"}', now(), now());
  UPDATE app.profiles SET city_id = v_city2 WHERE id IN (v_admin2, v_cour2);
  UPDATE app.profiles SET role = 'admin' WHERE id = v_admin2;
  UPDATE app.profiles SET role = 'courier' WHERE id = v_cour2;
  INSERT INTO app.partners (id, city_id, name, active) VALUES ('20000000-0000-4000-8000-000000000099', v_city2, 'P2', true);
  INSERT INTO app.couriers (id, city_id, partner_id, active)
  VALUES (v_cour2, v_city2, '20000000-0000-4000-8000-000000000099', true);
END $$;

-- 1. Share settings ------------------------------------------------------------------------------------

SELECT is((pg_temp.dc() -> 'share' -> 'city' ->> 'mode'), 'none', 'a city starts with no office share');

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is((api.admin_set_share('percent', 20) -> 'city') - 'updated_at', '{"mode": "percent", "value": 20}'::jsonb,
  'the city default becomes 20 percent of the fee');
SELECT is(
  (api.admin_set_share('fixed', 500, '30000000-0000-4000-8000-000000000022') -> 'overrides') -> 0 ->> 'name',
  'Dev Courier 2', 'courier 2 gets a fixed 5 pounds of their own');
SELECT throws_ok($$SELECT api.admin_set_share('percent', 101)$$, 'PT400', 'invalid_payload:value', 'a percent above 100 is refused');
SELECT throws_ok($$SELECT api.admin_set_share('percent', -1)$$, 'PT400', 'invalid_payload:value', 'a negative percent is refused');
SELECT throws_ok($$SELECT api.admin_set_share('percent', 12.345)$$, 'PT400', 'invalid_payload:value', 'more than two decimals are refused');
SELECT throws_ok($$SELECT api.admin_set_share('fixed', -100)$$, 'PT400', 'invalid_payload:value', 'a negative fixed amount is refused');
SELECT throws_ok($$SELECT api.admin_set_share('fixed', 10.5)$$, 'PT400', 'invalid_payload:value', 'a fixed amount is whole piastres');
SELECT throws_ok($$SELECT api.admin_set_share('half', 1)$$, 'PT400', 'invalid_payload:mode', 'an unknown mode is refused');
SELECT throws_ok($$SELECT api.admin_set_share('city')$$, 'PT400', 'invalid_payload:mode', 'only a courier can follow the city');
SELECT throws_ok($$SELECT api.admin_set_share('none', NULL, '30000000-0000-4000-8000-000000000093')$$, 'PT404', 'not_found',
  'another city''s courier is not found');
RESET ROLE;

SELECT is(
  ARRAY[app.office_share_of('{"city":{"mode":"percent","value":12.5}}', NULL, 1500),
        app.office_share_of('{"city":{"mode":"fixed","value":2000}}', NULL, 1500),
        app.office_share_of('{"city":{"mode":"none","value":0}}', NULL, 1500),
        app.office_share_of(NULL, NULL, 1500),
        app.office_share_of('{"city":{"mode":"percent","value":20},"couriers":{"30000000-0000-4000-8000-000000000022":{"mode":"fixed","value":500}}}',
                            '30000000-0000-4000-8000-000000000022', 1500)],
  ARRAY[188, 1500, 0, 0, 500]::bigint[],
  'share: percent rounds half up, fixed is capped at the fee, none and no rule give nothing, an override wins');

-- 2. The day's orders ------------------------------------------------------------------------------------

-- A: delivered by courier 1, price agreed by phone, with a receipt.
SELECT pg_temp.mk('A', 'delivered', '30000000-0000-4000-8000-000000000021', 1, 1500, 10000, 11500);
SELECT pg_temp.ev('A', 1, 'approve_price', 'price_pending', 'price_pending', 'courier', NULL, '{"by":"phone"}');
SELECT pg_temp.ev('A', 2, 'mark_delivered', 'arrived', 'delivered', 'courier');
SELECT pg_temp.receipt('A');
-- B: delivered by courier 1 without a receipt.
SELECT pg_temp.mk('B', 'delivered', '30000000-0000-4000-8000-000000000021', 2, 2000, 5000, 7000);
SELECT pg_temp.ev('B', 1, 'mark_delivered', 'arrived', 'delivered', 'courier');
-- C: delivered by courier 2, who has a fixed share.
SELECT pg_temp.mk('C', 'delivered', '30000000-0000-4000-8000-000000000022', 3, 1500, 3000, 4500);
SELECT pg_temp.ev('C', 1, 'mark_delivered', 'arrived', 'delivered', 'courier');
SELECT pg_temp.receipt('C');
-- D: the customer refused the price on WhatsApp, courier 1 recorded it; a fine still due.
SELECT pg_temp.mk('D', 'cancelled', '30000000-0000-4000-8000-000000000021', 4, 1500, 9000);
SELECT pg_temp.ev('D', 1, 'reject_price', 'price_pending', 'cancelled', 'courier', 'price_refused', '{"by":"whatsapp"}');
INSERT INTO app.customer_fines (city_id, customer_id, order_id, amount_piastres)
VALUES ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000011', pg_temp.id('D'), 1500);
-- E: the customer cancelled at the shop of courier 2, who collected the fine.
SELECT pg_temp.mk('E', 'cancelled', '30000000-0000-4000-8000-000000000022', 5, 1500);
SELECT pg_temp.ev('E', 1, 'cancel', 'at_source', 'cancelled', 'customer');
INSERT INTO app.customer_fines (city_id, customer_id, order_id, amount_piastres, status, settled_at, settled_by, settled_role)
VALUES ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000011', pg_temp.id('E'), 1500,
        'paid', now(), '30000000-0000-4000-8000-000000000022', 'courier');
-- F: cancelled before any courier, free.
SELECT pg_temp.mk('F', 'cancelled', NULL, 6, 1500);
SELECT pg_temp.ev('F', 1, 'cancel', 'approved', 'cancelled', 'customer');
-- G: nobody accepted it.
SELECT pg_temp.mk('G', 'unavailable', NULL, 7, 1500);
SELECT pg_temp.ev('G', 1, 'give_up', 'approved', 'unavailable', 'system', 'no_courier');
-- H: still at the shop with courier 1.
SELECT pg_temp.mk('H', 'at_source', '30000000-0000-4000-8000-000000000021', 8, 1500);
-- Y: yesterday, delivered by courier 1; not part of today.
SELECT pg_temp.mk('Y', 'delivered', '30000000-0000-4000-8000-000000000021', 600, 1500, 4000, 5500, 1);

SELECT is((SELECT office_share_rule FROM app.orders WHERE id = pg_temp.id('A')),
  '{"city": {"mode": "percent", "value": 20}, "couriers": {"30000000-0000-4000-8000-000000000022": {"mode": "fixed", "value": 500}}}'::jsonb,
  'each new order keeps the rules in force when it was created');

INSERT INTO pg_temp.ctx VALUES ('doc', pg_temp.dc()::text);
CREATE FUNCTION pg_temp.doc() RETURNS jsonb LANGUAGE sql AS $$ SELECT v::jsonb FROM pg_temp.ctx WHERE k = 'doc' $$;

SELECT is(pg_temp.doc() -> 'totals', '{
  "orders": 8, "delivered": 3, "cancelled": 3, "no_courier": 1, "open": 1,
  "bought_piastres": 18000, "collected_piastres": 23000, "fees_piastres": 5000, "office_share_piastres": 1200,
  "fines_paid_piastres": 1500, "fines_due_piastres": 1500, "fines_collected_piastres": 1500, "owed_piastres": 2700
}'::jsonb, 'the totals add up from the day''s orders: 300 + 400 + 500 of share, and the fine courier 2 collected');
SELECT is(pg_temp.doc() ->> 'day', to_char((now() AT TIME ZONE 'Africa/Cairo')::date, 'YYYY-MM-DD'), 'no day means today in Cairo');
SELECT is((pg_temp.doc() ->> 'today')::boolean, true, 'and it says so');

SELECT is(pg_temp.courier(pg_temp.doc(), '30000000-0000-4000-8000-000000000021') - 'orders' - 'courier_id', '{
  "name": "Dev Courier 1", "rule": {"mode": "percent", "value": 20, "own": false},
  "delivered": 2, "bought_piastres": 15000, "collected_piastres": 18500, "fees_piastres": 3500,
  "office_share_piastres": 700, "fines_collected_piastres": 0, "owed_piastres": 700
}'::jsonb, 'courier 1 owes 20 percent of two fees');
SELECT is(pg_temp.courier(pg_temp.doc(), '30000000-0000-4000-8000-000000000022') - 'orders' - 'courier_id', '{
  "name": "Dev Courier 2", "rule": {"mode": "fixed", "value": 500, "own": true},
  "delivered": 1, "bought_piastres": 3000, "collected_piastres": 4500, "fees_piastres": 1500,
  "office_share_piastres": 500, "fines_collected_piastres": 1500, "owed_piastres": 2000
}'::jsonb, 'courier 2 owes their fixed share and the fine they collected: fines are the office''s money');
SELECT is(
  (SELECT sum((c ->> 'owed_piastres')::bigint) FROM jsonb_array_elements(pg_temp.doc() -> 'couriers') c),
  (pg_temp.doc() -> 'totals' ->> 'owed_piastres')::numeric,
  'the couriers'' rows add up to the total owed');
SELECT is(
  (SELECT array_agg(o ->> 'kind' ORDER BY o ->> 'created_at')
   FROM jsonb_array_elements(pg_temp.courier(pg_temp.doc(), '30000000-0000-4000-8000-000000000021') -> 'orders') o),
  ARRAY['delivered', 'delivered', 'price_refused', 'open'],
  'a courier''s row carries their orders of the day, with what became of each');
SELECT is(
  (SELECT o -> 'fine' FROM jsonb_array_elements(pg_temp.courier(pg_temp.doc(), '30000000-0000-4000-8000-000000000022') -> 'orders') o
   WHERE o ->> 'id' = pg_temp.id('E')::text) - 'id',
  '{"amount_piastres": 1500, "status": "paid", "settled_role": "courier"}'::jsonb, 'an order shows its fine');
SELECT is(
  (SELECT array_agg(c ->> 'name' ORDER BY c ->> 'name') FROM jsonb_array_elements(pg_temp.doc() -> 'couriers') c),
  ARRAY['Dev Courier 1', 'Dev Courier 2'], 'only couriers who carried an order that day have a row');

-- 3. Review groups ----------------------------------------------------------------------------------

SELECT is(
  (SELECT array_agg(g ->> 'group' ORDER BY n) FROM jsonb_array_elements(pg_temp.doc() -> 'review') WITH ORDINALITY t(g, n)),
  ARRAY['price_by_phone', 'price_refused', 'cancelled_at_shop', 'fine_due', 'open', 'no_receipt'],
  'six review groups, always in the same order');
SELECT is(pg_temp.grp(pg_temp.doc(), 'price_by_phone'), ARRAY['A'], 'a price the courier recorded by phone');
SELECT is(pg_temp.grp(pg_temp.doc(), 'price_refused'), ARRAY['D'], 'the refused price');
SELECT is(pg_temp.grp(pg_temp.doc(), 'cancelled_at_shop'), ARRAY['E'], 'the cancel at the shop, not the early one');
SELECT is(pg_temp.grp(pg_temp.doc(), 'fine_due'), ARRAY['D'], 'the fine still due, not the collected one');
SELECT is(pg_temp.grp(pg_temp.doc(), 'open'), ARRAY['H'], 'the order still open');
SELECT is(pg_temp.grp(pg_temp.doc(), 'no_receipt'), ARRAY['B'], 'the delivered order without a receipt photo');
SELECT is(
  (SELECT i - 'order_id' - 'created_at' - 'code' FROM jsonb_array_elements(pg_temp.doc() -> 'review') g,
     jsonb_array_elements(g -> 'items') i WHERE g ->> 'group' = 'price_refused'),
  '{"customer_name": "Dev Customer 1", "courier_name": "Dev Courier 1", "state": "cancelled", "amount_piastres": 9000,
    "by": "whatsapp", "paid_cancel": true, "end_actor": "courier", "done": false,
    "fine": {"id": null, "amount_piastres": 1500, "status": "due", "settled_role": null}}'::jsonb
    || jsonb_build_object('fine', jsonb_build_object('id', (SELECT id FROM app.customer_fines WHERE order_id = pg_temp.id('D')),
       'amount_piastres', 1500, 'status', 'due', 'settled_role', NULL)),
  'a review item says who, how the answer came, the amount and the fine');

-- 4. Ticks ------------------------------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(api.admin_review_tick(pg_temp.id('A'), 'price_by_phone', true) ->> 'done', 'true', 'tick an item');
SELECT lives_ok($$SELECT api.admin_review_tick(pg_temp.id('A'), 'price_by_phone', true)$$, 'ticking twice is fine');
SELECT lives_ok($$SELECT api.admin_review_tick(pg_temp.id('D'), 'fine_due', true)$$, 'tick another');
SELECT throws_ok($$SELECT api.admin_review_tick(pg_temp.id('A'), 'other', true)$$, 'PT400', 'invalid_payload:group', 'an unknown group is refused');
SELECT throws_ok($$SELECT api.admin_review_tick(pg_temp.id('A'), 'open', NULL)$$, 'PT400', 'invalid_payload:done', 'done is needed');
SELECT throws_ok($$SELECT api.admin_review_tick(gen_random_uuid(), 'open', true)$$, 'PT404', 'not_found', 'an unknown order is not found');
RESET ROLE;
SELECT is(
  (SELECT array_agg((i ->> 'done') || ':' || (g ->> 'group') ORDER BY g ->> 'group')
   FROM jsonb_array_elements(pg_temp.dc() -> 'review') g, jsonb_array_elements(g -> 'items') i
   WHERE i ->> 'order_id' IN (pg_temp.id('A')::text, pg_temp.id('D')::text)),
  ARRAY['true:fine_due', 'true:price_by_phone', 'false:price_refused'],
  'ticks are kept on the server, per order and group');
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(api.admin_review_tick(pg_temp.id('A'), 'price_by_phone', false) ->> 'done', 'false', 'untick');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM app.day_review_ticks), 1, 'untick removes the tick');

-- 5. The snapshot does not move -------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT lives_ok($$SELECT api.admin_set_share('fixed', 100)$$, 'the office changes the city to 1 pound an order');
SELECT lives_ok($$SELECT api.admin_set_share('city', NULL, '30000000-0000-4000-8000-000000000022')$$, 'and drops courier 2''s own share');
RESET ROLE;
SELECT is(pg_temp.dc() -> 'totals' -> 'office_share_piastres', '1200'::jsonb, 'orders already made keep the share they were made with');
UPDATE app.orders SET office_share_rule = '{}'::jsonb WHERE id = pg_temp.id('A');
SELECT is((SELECT office_share_rule -> 'city' ->> 'mode' FROM app.orders WHERE id = pg_temp.id('A')), 'percent',
  'and the kept rule cannot be written over');
SELECT pg_temp.mk('J', 'delivered', '30000000-0000-4000-8000-000000000022', 9, 1500, 2000, 3500);
SELECT pg_temp.mk('K', 'delivered', '30000000-0000-4000-8000-000000000021', 10, 50, 2000, 2050);
SELECT is(
  (SELECT array_agg((o ->> 'office_share_piastres')::int ORDER BY o ->> 'created_at')
   FROM jsonb_array_elements(pg_temp.dc() -> 'couriers') c, jsonb_array_elements(c -> 'orders') o
   WHERE o ->> 'id' IN (pg_temp.id('J')::text, pg_temp.id('K')::text)),
  ARRAY[100, 50], 'new orders follow the new rule; a fixed share never takes more than the fee');

-- A real order through create_order keeps the rule too.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
INSERT INTO pg_temp.ctx VALUES ('real', (api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000003', 'عيش', 8000, 'cash')) ->> 'id');
RESET ROLE;
SELECT is((SELECT office_share_rule FROM app.orders WHERE id = pg_temp.id('real')),
  '{"city": {"mode": "fixed", "value": 100}, "couriers": {}}'::jsonb, 'create_order keeps the rule in force');

-- 6. Closing the day ---------------------------------------------------------------------------------

INSERT INTO pg_temp.ctx SELECT 'fineD', id::text FROM app.customer_fines WHERE order_id = pg_temp.id('D');

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(api.admin_day_report(((now() AT TIME ZONE 'Africa/Cairo')::date)), NULL, 'no report before the day is closed');
SELECT is(api.admin_close_day((now() AT TIME ZONE 'Africa/Cairo')::date) ->> 'closed_by_name', 'Dev Admin 1', 'closing saves who closed it');
SELECT is(api.admin_day_report((now() AT TIME ZONE 'Africa/Cairo')::date) -> 'totals' ->> 'owed_piastres', '2850',
  'the report keeps the totals: 2700 and the two new orders');
SELECT throws_ok($$SELECT api.admin_close_day(NULL)$$, 'PT400', 'invalid_payload:day', 'closing needs a day');
SELECT throws_ok($$SELECT api.admin_close_day((now() AT TIME ZONE 'Africa/Cairo')::date + 1)$$, 'PT400', 'invalid_payload:day',
  'a day after today cannot be closed');
SELECT throws_ok($$SELECT api.admin_day_count((now() AT TIME ZONE 'Africa/Cairo')::date + 1)$$, 'PT400', 'invalid_payload:day',
  'nor counted');
SELECT api.admin_settle_fine(pg_temp.id('fineD'), 'paid');
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000002');
SELECT is(api.admin_close_day((now() AT TIME ZONE 'Africa/Cairo')::date) -> 'totals' ->> 'fines_due_piastres', '0',
  'closing again saves the day as it is now');
RESET ROLE;
SELECT is((SELECT count(*)::int || ':' || max(p.name) FROM app.day_reports r JOIN app.profiles p ON p.id = r.closed_by),
  '1:Dev Admin 2', 'and replaces the earlier report');
SELECT is(pg_temp.dc() -> 'report' ->> 'closed_by_name', 'Dev Admin 2', 'the count shows who closed the day');
SELECT is(pg_temp.dc(((now() AT TIME ZONE 'Africa/Cairo')::date - 1)) -> 'totals' ->> 'delivered', '1',
  'yesterday has its own orders');

-- 7. Who may ask ---------------------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000091');
SELECT is(api.admin_day_count() -> 'totals' ->> 'orders', '0', 'the other city sees none of these orders');
SELECT throws_ok(format('SELECT api.admin_review_tick(%L, %L, true)', pg_temp.id('A'), 'open'), 'PT404', 'not_found',
  'and cannot tick them');
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok($$SELECT api.admin_day_count()$$, 'PT403', 'transition_not_allowed', 'a courier gets 403');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
