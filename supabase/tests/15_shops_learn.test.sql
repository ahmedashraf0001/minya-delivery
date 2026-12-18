BEGIN;
SELECT plan(22);

-- Orders here go through the office; the automatic path is tested in 17_auto_dispatch.
UPDATE app.settings SET auto_dispatch = false;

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

-- A new order that courier 1 took to the shop.
CREATE FUNCTION pg_temp.order_at_shop(p_text text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_cour uuid := '30000000-0000-4000-8000-000000000021';
  v_admin uuid := '30000000-0000-4000-8000-000000000001';
  v_oid uuid;
BEGIN
  UPDATE app.orders SET state = 'cancelled' WHERE customer_id = '30000000-0000-4000-8000-000000000011'
    AND state NOT IN ('cancelled', 'delivered');
  PERFORM pg_temp.act_as('30000000-0000-4000-8000-000000000011');
  v_oid := ((api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001', p_text, 8000, 'cash'))->>'id')::uuid;
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.act_as(v_admin);
  PERFORM api.order_command(v_oid, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_oid, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_oid, 'offer', 3, gen_random_uuid(), jsonb_build_object('courier_id', v_cour));
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.act_as(v_cour);
  PERFORM api.order_command(v_oid, 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
  EXECUTE 'RESET ROLE';
  RETURN v_oid;
END;
$$;

UPDATE app.settings SET open_minute = NULL, close_minute = NULL;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT api.start_shift();
RESET ROLE;

INSERT INTO app.shops (id, city_id, name, category, point, source, source_ref, confirmed) VALUES
  ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'بقالة الهدى', 'grocery',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3400, 30.5200), 4326), 'open_data', 'test:1', false),
  ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'فرن السلام', 'bakery',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3500, 30.5250), 4326), 'person', NULL, true);

INSERT INTO pg_temp.ctx VALUES ('o1', pg_temp.order_at_shop('عيش')::text);

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.record_purchase_shop(pg_temp.id('o1'), '60000000-0000-4000-8000-000000000001', NULL, NULL, 'bakery', 30.52, 31.34)$$,
  'PT403', NULL, 'not before the courier is at the shop');
SELECT api.order_command(pg_temp.id('o1'), 'arrive_at_source', 5, gen_random_uuid(), '{}'::jsonb);

-- A shop nobody listed.
SELECT is(
  api.record_purchase_shop(pg_temp.id('o1'), NULL, 'مخبز الأمانة', 'bakery', 'bakery', 30.5210, 31.3410)->>'created',
  'true', 'a new name becomes a shop');
SELECT is(
  api.record_purchase_shop(pg_temp.id('o1'), NULL, 'مخبز الامانه', 'bakery', 'bakery', 30.5211, 31.3411)->>'created',
  'false', 'the same name written another way close by is the same shop');
SELECT results_eq(
  $$SELECT confirmed, purchases FROM api.courier_shops() WHERE name = 'مخبز الأمانة'$$,
  $$VALUES (false, 1)$$, 'one order counts once however often it is said, and one courier does not confirm a shop');

-- Changing the answer moves the purchase.
SELECT is(
  api.record_purchase_shop(pg_temp.id('o1'), '60000000-0000-4000-8000-000000000001', NULL, NULL, 'bakery', 30.5202, 31.3402)->>'name',
  'بقالة الهدى', 'a listed shop is chosen by id');
SELECT is((SELECT count(*)::int FROM api.courier_shops() WHERE name = 'مخبز الأمانة'), 0,
  'the shop only the first answer made goes away');
-- Far from where the shop was first put, a position does not count for its place.
SELECT api.record_purchase_shop(pg_temp.id('o1'), '60000000-0000-4000-8000-000000000001', NULL, NULL, 'bakery', 30.5230, 31.3400);
RESET ROLE;
SELECT ok((SELECT point IS NULL FROM app.shop_purchases WHERE order_id = pg_temp.id('o1')),
  'a position 330 m from where the shop was first put is not kept');
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT api.record_purchase_shop(pg_temp.id('o1'), '60000000-0000-4000-8000-000000000001', NULL, NULL, 'bakery', 30.5202, 31.3402);
SELECT results_eq(
  $$SELECT confirmed, purchases, also_sells FROM api.courier_shops() WHERE id = '60000000-0000-4000-8000-000000000001'$$,
  $$VALUES (false, 1, '{}'::text[])$$, 'one courier buying there does not confirm a shop from open data yet');

SELECT throws_ok(
  $$SELECT api.record_purchase_shop(pg_temp.id('o1'), NULL, 'محل بعيد', 'other', NULL, 10, 10)$$,
  'PT422', 'guard_failed:outside_city', 'a new shop must be in the city');
SELECT throws_ok(
  $$SELECT api.record_purchase_shop(pg_temp.id('o1'), NULL, 'محل', 'spaceship', NULL, 30.52, 31.34)$$,
  'PT400', NULL, 'an unknown kind is refused');
SELECT throws_ok(
  $$SELECT api.record_purchase_shop(pg_temp.id('o1'), NULL, 'محل بلا مكان', 'other', NULL, NULL, NULL)$$,
  'PT400', NULL, 'a new shop needs a place');
SELECT throws_ok(
  $$SELECT api.record_purchase_shop(pg_temp.id('o1'), NULL, '!! |', 'other', NULL, 30.52, 31.34)$$,
  'PT400', 'invalid_payload:name', 'a name of marks only is refused');
RESET ROLE;

-- Other people.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT throws_ok(
  $$SELECT api.record_purchase_shop(pg_temp.id('o1'), '60000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, NULL)$$,
  'PT404', NULL, 'another courier cannot answer for this order');
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.record_purchase_shop(pg_temp.id('o1'), '60000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, NULL)$$,
  'PT404', NULL, 'nor can the customer');
SELECT throws_ok($$SELECT * FROM app.shop_purchases$$, '42501', NULL, 'the table itself is closed');
SELECT throws_ok($$SELECT app.learn_shop('60000000-0000-4000-8000-000000000001')$$, '42501', NULL, 'and so is the learning');
RESET ROLE;

-- A second courier buying the same kind confirms the shop and teaches its place and what else is sold. Written
-- straight to the table because one customer has one running order at a time.
INSERT INTO app.shop_purchases (order_id, shop_id, courier_id, kind, point)
SELECT o.id, '60000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000022', 'bakery',
       extensions.ST_SetSRID(extensions.ST_MakePoint(31.3402, 30.5202), 4326)
FROM (
  SELECT pg_temp.order_at_shop('عيش تاني') AS id
) o;
SELECT app.learn_shop('60000000-0000-4000-8000-000000000001');
SELECT results_eq(
  $$SELECT confirmed, purchases, also_sells FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000001'$$,
  $$VALUES (true, 2, ARRAY['bakery'])$$, 'two couriers confirm it, and a grocery that sold them bread is remembered for bread');
SELECT ok(
  (SELECT extensions.ST_Distance(point::extensions.geography,
     extensions.ST_SetSRID(extensions.ST_MakePoint(31.3402, 30.5202), 4326)::extensions.geography) < 2
   FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000001'),
  'an open data shop moves to where couriers stood');

-- A place a person set stays.
UPDATE app.shop_purchases SET shop_id = '60000000-0000-4000-8000-000000000002';
SELECT app.learn_shop('60000000-0000-4000-8000-000000000002');
SELECT is(
  (SELECT round(extensions.ST_X(point)::numeric, 4) FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000002'),
  31.3500, 'a shop a person placed does not move');
SELECT is(
  (SELECT also_sells FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000002'), '{}'::text[],
  'its own kind is not listed again');
SELECT is(
  (SELECT round(extensions.ST_Y(origin_point)::numeric, 4) FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000001'),
  30.5200, 'where a shop was first put never changes');
SELECT is(app.shop_name_key('  صَيْدليّة  الشِّفاء! '), app.shop_name_key('صيدليه الشفاء'), 'names are compared without marks');

SELECT * FROM finish();
ROLLBACK;
