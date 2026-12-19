BEGIN;
SELECT plan(90);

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

-- The SQLSTATE a statement fails with, or 'ok'.
CREATE FUNCTION pg_temp.code(p_sql text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END;
$$;

-- An order written straight to the table, in the first city.
CREATE FUNCTION pg_temp.mk(
  p_state text, p_customer uuid, p_courier uuid, p_created timestamptz, p_text text,
  p_budget bigint DEFAULT 8000, p_quoted bigint DEFAULT NULL, p_collected bigint DEFAULT NULL, p_due bigint DEFAULT NULL
)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO app.orders (
    city_id, state, customer_id, courier_id, address_id, zone_id, request_text,
    budget_piastres, delivery_fee_piastres, quoted_price_piastres, amount_due_piastres, collected_piastres,
    payment_method, settings_snapshot, created_at, updated_at
  )
  VALUES (
    '10000000-0000-4000-8000-000000000001', p_state, p_customer, p_courier,
    CASE p_customer WHEN '30000000-0000-4000-8000-000000000011' THEN '40000000-0000-4000-8000-000000000001'::uuid
                    ELSE '40000000-0000-4000-8000-000000000003'::uuid END,
    '10000000-0000-4000-8000-000000000011', p_text,
    p_budget, 1500, p_quoted, p_due, p_collected, 'cash', '{}'::jsonb, p_created, p_created
  )
  RETURNING id;
$$;

CREATE FUNCTION pg_temp.ev(
  p_order uuid, p_version int, p_action text, p_from text, p_to text, p_role text, p_at timestamptz,
  p_reason text DEFAULT NULL, p_actor uuid DEFAULT NULL
)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO app.order_events (city_id, order_id, version, action, from_state, to_state, actor_id, actor_role, reason, created_at)
  VALUES ('10000000-0000-4000-8000-000000000001', p_order, p_version, p_action, p_from, p_to, p_actor, p_role, p_reason, p_at);
$$;

-- An empty slate in the first city; other tests' leftovers would change every count.
DELETE FROM app.orders;
DELETE FROM app.shops;
UPDATE app.settings SET open_minute = NULL, close_minute = NULL;

-- A second city with its own admin, customer and order.
DO $$
DECLARE
  v_city2 uuid := '10000000-0000-4000-8000-000000000002';
  v_zone2 uuid := '10000000-0000-4000-8000-000000000021';
  v_partner2 uuid := '20000000-0000-4000-8000-000000000099';
  v_admin2 uuid := '30000000-0000-4000-8000-000000000091';
  v_cust2 uuid := '30000000-0000-4000-8000-000000000092';
  v_cour2 uuid := '30000000-0000-4000-8000-000000000093';
  v_addr2 uuid := '40000000-0000-4000-8000-000000000091';
BEGIN
  INSERT INTO app.cities (id, name, slug, bounds, active)
  VALUES (v_city2, 'Second City Box', 'second-city', extensions.ST_SetSRID(extensions.ST_MakePolygon(
    extensions.ST_GeomFromText('LINESTRING(30.70 28.05, 30.80 28.05, 30.80 28.15, 30.70 28.15, 30.70 28.05)')), 4326), true);
  INSERT INTO app.settings (city_id, max_order_piastres, first_order_max_piastres, offer_timeout_seconds, enabled_payment_methods)
  VALUES (v_city2, 50000, 20000, 45, ARRAY['cash']::text[]);
  INSERT INTO app.zones (id, city_id, name, geom, delivery_fee_piastres, active)
  VALUES (v_zone2, v_city2, 'Second Central Zone', extensions.ST_SetSRID(extensions.ST_MakePolygon(
    extensions.ST_GeomFromText('LINESTRING(30.72 28.07, 30.78 28.07, 30.78 28.13, 30.72 28.13, 30.72 28.07)')), 4326), 1500, true);

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, phone, phone_confirmed_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (v_admin2, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin_c2@dev.local', '201000000091', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Admin"}', now(), now()),
    (v_cust2, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'cust_c2@dev.local', '201000000092', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Customer"}', now(), now()),
    (v_cour2, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'cour_c2@dev.local', '201000000093', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Courier"}', now(), now());
  UPDATE app.profiles SET city_id = v_city2 WHERE id IN (v_admin2, v_cust2, v_cour2);
  UPDATE app.profiles SET role = 'admin' WHERE id = v_admin2;
  UPDATE app.profiles SET role = 'courier' WHERE id = v_cour2;
  INSERT INTO app.partners (id, city_id, name, active) VALUES (v_partner2, v_city2, 'City2 Partner', true);
  INSERT INTO app.couriers (id, city_id, partner_id, active) VALUES (v_cour2, v_city2, v_partner2, true);
  INSERT INTO app.addresses (id, city_id, customer_id, point, street, landmark)
  VALUES (v_addr2, v_city2, v_cust2, extensions.ST_SetSRID(extensions.ST_MakePoint(30.75, 28.10), 4326), 'City2 Main St', 'Near City2 Tower');

  INSERT INTO app.orders (
    city_id, state, customer_id, address_id, zone_id, request_text, budget_piastres, delivery_fee_piastres,
    payment_method, settings_snapshot
  )
  VALUES (v_city2, 'submitted', v_cust2, v_addr2, v_zone2, 'City2 order', 7000, 1500, 'cash', '{}'::jsonb);
END $$;

INSERT INTO app.shops (id, city_id, name, category, point, source, source_ref, confirmed, created_at, added_by) VALUES
  ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'بقالة الهدى', 'grocery',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3400, 30.5200), 4326), 'open_data', 'test:1', false, now() - interval '30 days', NULL),
  ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'فرن السلام', 'bakery',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3500, 30.5250), 4326), 'person', NULL, true, now(), NULL),
  ('60000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'مخبز الأمانة', 'bakery',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3450, 30.5300), 4326), 'purchase', NULL, false, now(),
   '30000000-0000-4000-8000-000000000021'),
  ('60000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000002', 'محل المدينة الثانية', 'other',
   extensions.ST_SetSRID(extensions.ST_MakePoint(30.75, 28.10), 4326), 'person', NULL, true, now(), NULL);
INSERT INTO app.shops (id, city_id, name, category, point, active) VALUES
  ('60000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001', 'محل مقفول', 'other',
   extensions.ST_SetSRID(extensions.ST_MakePoint(31.3300, 30.5000), 4326), false);

-- A real order through the commands, so the timeline has the events the app writes: customer 2 asks, the office
-- sends it to courier 1, who is at the shop and says where.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT api.start_shift();
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
INSERT INTO pg_temp.ctx VALUES ('tl', ((api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000003', 'عيش وجبنة', 8000, 'cash'))->>'id'));
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT api.order_command(pg_temp.id('tl'), 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
SELECT api.order_command(pg_temp.id('tl'), 'approve', 2, gen_random_uuid(), '{}'::jsonb);
SELECT api.order_command(pg_temp.id('tl'), 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT api.order_command(pg_temp.id('tl'), 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
SELECT api.order_command(pg_temp.id('tl'), 'arrive_at_source', 5, gen_random_uuid(), '{}'::jsonb);
SELECT api.record_purchase_shop(pg_temp.id('tl'), '60000000-0000-4000-8000-000000000002', NULL, NULL, 'bakery', 30.525, 31.35);
RESET ROLE;

INSERT INTO app.order_attachments (city_id, order_id, uploaded_by, storage_path, kind, created_at)
SELECT '10000000-0000-4000-8000-000000000001', pg_temp.id('tl'), '30000000-0000-4000-8000-000000000012',
       'orders/' || pg_temp.id('tl') || '/' || k || '.jpg', k, now() + i * interval '1 second'
FROM (VALUES ('request', 1), ('price', 2), ('receipt', 3)) v(k, i);

-- The orders of the period tests. T is midnight today, Cairo time.
DO $$
DECLARE
  t0 timestamptz := app.cairo_day_start(0);
  c1 uuid := '30000000-0000-4000-8000-000000000011';
  c2 uuid := '30000000-0000-4000-8000-000000000012';
  k1 uuid := '30000000-0000-4000-8000-000000000021';
  k2 uuid := '30000000-0000-4000-8000-000000000022';
  adm uuid := '30000000-0000-4000-8000-000000000001';
  o uuid;
BEGIN
  -- Delivered: stages 3 + 2 + 8 + 9 + 9 = 31 minutes, a dearer price.
  o := pg_temp.mk('delivered', c1, k1, t0 + interval '1 hour', 'طلب أول', 8000, 9500, 11000, 11000);
  INSERT INTO pg_temp.ctx VALUES ('d1', o::text);
  PERFORM pg_temp.ev(o, 1, 'approve', 'in_review', 'approved', 'admin', t0 + interval '1 hour 3 minutes');
  PERFORM pg_temp.ev(o, 2, 'accept_offer', 'offered', 'accepted', 'courier', t0 + interval '1 hour 5 minutes');
  PERFORM pg_temp.ev(o, 3, 'arrive_at_source', 'accepted', 'at_source', 'courier', t0 + interval '1 hour 13 minutes');
  PERFORM pg_temp.ev(o, 4, 'mark_purchased', 'price_pending', 'purchased', 'courier', t0 + interval '1 hour 22 minutes');
  PERFORM pg_temp.ev(o, 5, 'mark_delivered', 'arrived', 'delivered', 'courier', t0 + interval '1 hour 31 minutes');
  -- 1 + 2 + 2 + 3 + 5 = 13 minutes, a price under the budget, the amount only due.
  o := pg_temp.mk('delivered', c1, k1, t0 + interval '2 hours', 'طلب تاني', 8000, 7000, NULL, 9000);
  INSERT INTO pg_temp.ctx VALUES ('d2', o::text);
  PERFORM pg_temp.ev(o, 1, 'approve', 'in_review', 'approved', 'admin', t0 + interval '2 hours 1 minute');
  PERFORM pg_temp.ev(o, 2, 'accept_offer', 'offered', 'accepted', 'courier', t0 + interval '2 hours 3 minutes');
  PERFORM pg_temp.ev(o, 3, 'arrive_at_source', 'accepted', 'at_source', 'courier', t0 + interval '2 hours 5 minutes');
  PERFORM pg_temp.ev(o, 4, 'mark_purchased', 'price_pending', 'purchased', 'courier', t0 + interval '2 hours 8 minutes');
  PERFORM pg_temp.ev(o, 5, 'mark_delivered', 'arrived', 'delivered', 'courier', t0 + interval '2 hours 13 minutes');

  -- Cancelled by the customer before the price (twice), while the price waited, and by the office.
  o := pg_temp.mk('cancelled', c1, NULL, t0 + interval '3 hours', 'إلغاء قبل السعر');
  INSERT INTO pg_temp.ctx VALUES ('c1', o::text);
  PERFORM pg_temp.ev(o, 1, 'cancel', 'approved', 'cancelled', 'customer', t0 + interval '3 hours 10 minutes');
  o := pg_temp.mk('cancelled', c1, k2, t0 + interval '4 hours', 'غالي عليا', 8000, 12000);
  PERFORM pg_temp.ev(o, 1, 'cancel', 'price_pending', 'cancelled', 'customer', t0 + interval '4 hours 10 minutes');
  o := pg_temp.mk('cancelled', c1, NULL, t0 + interval '5 hours', 'ألغاه المكتب');
  PERFORM pg_temp.ev(o, 1, 'cancel', 'approved', 'cancelled', 'admin', t0 + interval '5 hours 10 minutes', 'تكرار', adm);
  o := pg_temp.mk('cancelled', c2, NULL, t0 + interval '6 hours', 'إلغاء تاني');
  PERFORM pg_temp.ev(o, 1, 'cancel', 'submitted', 'cancelled', 'customer', t0 + interval '6 hours 10 minutes');
  o := pg_temp.mk('unavailable', c1, NULL, t0 + interval '7 hours', 'مش موجود');
  PERFORM pg_temp.ev(o, 1, 'mark_unavailable', 'in_review', 'unavailable', 'admin', t0 + interval '7 hours 10 minutes', 'مفيش', adm);
  o := pg_temp.mk('refused', c1, k1, t0 + interval '8 hours', 'اترفض');
  INSERT INTO pg_temp.ctx VALUES ('r1', o::text);
  PERFORM pg_temp.ev(o, 1, 'mark_refused', 'arrived', 'refused', 'admin', t0 + interval '8 hours 10 minutes', 'العميل رفض الاستلام', adm);
  o := pg_temp.mk('failed', c1, k1, t0 + interval '9 hours', 'فشل');
  PERFORM pg_temp.ev(o, 1, 'mark_failed', 'on_the_way', 'failed', 'admin', t0 + interval '9 hours 10 minutes', 'العميل مش بيرد', adm);

  -- Yesterday, delivered after 20 minutes.
  o := pg_temp.mk('delivered', c1, k1, app.cairo_day_start(1) + interval '10 hours', 'امبارح', 8000, 8000, 8000, 8000);
  PERFORM pg_temp.ev(o, 1, 'mark_delivered', 'arrived', 'delivered', 'courier', app.cairo_day_start(1) + interval '10 hours 20 minutes');
  -- The first minute of the week, and the last minute before it.
  o := pg_temp.mk('cancelled', c1, NULL, app.cairo_day_start(6), 'أول الأسبوع');
  PERFORM pg_temp.ev(o, 1, 'cancel', 'approved', 'cancelled', 'admin', app.cairo_day_start(6) + interval '5 minutes', NULL, adm);
  PERFORM pg_temp.mk('cancelled', c1, NULL, app.cairo_day_start(6) - interval '1 minute', 'قبل الأسبوع');
  -- Last week (delivered after 20 minutes), this month, this quarter.
  o := pg_temp.mk('delivered', c1, k1, app.cairo_day_start(8) + interval '10 hours', 'الأسبوع اللي فات', 8000, 8000, 8000, 8000);
  PERFORM pg_temp.ev(o, 1, 'mark_delivered', 'arrived', 'delivered', 'courier', app.cairo_day_start(8) + interval '10 hours 20 minutes');
  UPDATE app.orders SET delivery_fee_piastres = 1000 WHERE id = o;
  PERFORM pg_temp.mk('cancelled', c1, NULL, app.cairo_day_start(20) + interval '10 hours', 'الشهر ده');
  PERFORM pg_temp.mk('delivered', c1, k1, app.cairo_day_start(60) + interval '10 hours', 'الربع ده', 8000, 8000, 8000, 8000);

  -- Offers: courier 2 accepted one after two minutes, declined one, let one run out, and one was taken back.
  INSERT INTO app.dispatch_offers (city_id, order_id, courier_id, offered_by, status, expires_at, responded_at, created_at)
  SELECT '10000000-0000-4000-8000-000000000001', pg_temp.id('d1'), k2, adm, 'accepted', t0 + interval '1 day',
         t0 + interval '12 minutes', t0 + interval '10 minutes';
  INSERT INTO app.dispatch_offers (city_id, order_id, courier_id, offered_by, status, expires_at, responded_at, created_at)
  SELECT '10000000-0000-4000-8000-000000000001', pg_temp.id('c1'), k2, adm, 'declined', t0 + interval '1 day',
         t0 + interval '21 minutes', t0 + interval '20 minutes';
  INSERT INTO app.dispatch_offers (city_id, order_id, courier_id, offered_by, status, expires_at, responded_at, created_at)
  SELECT '10000000-0000-4000-8000-000000000001', pg_temp.id('d2'), k2, adm, 'expired', t0 + interval '1 day',
         t0 + interval '31 minutes', t0 + interval '30 minutes';
  INSERT INTO app.dispatch_offers (city_id, order_id, courier_id, offered_by, status, expires_at, responded_at, created_at)
  SELECT '10000000-0000-4000-8000-000000000001', pg_temp.id('r1'), k2, adm, 'cancelled', t0 + interval '1 day',
         t0 + interval '41 minutes', t0 + interval '40 minutes';
END $$;

-- Two purchases at the shop a courier added.
INSERT INTO app.shop_purchases (order_id, shop_id, courier_id, kind, point)
SELECT pg_temp.id(k), '60000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000021', 'bakery',
       extensions.ST_SetSRID(extensions.ST_MakePoint(31.3450, 30.5300), 4326)
FROM (VALUES ('d1'), ('d2')) v(k);
SELECT app.learn_shop('60000000-0000-4000-8000-000000000003');

-- Who may ask ---------------------------------------------------------------------------------------------

CREATE TEMP TABLE pg_temp.calls (q text);
INSERT INTO pg_temp.calls VALUES
  ('SELECT api.admin_orders()'),
  ('SELECT api.admin_order_timeline(gen_random_uuid())'),
  ('SELECT api.admin_courier_stats()'),
  ('SELECT api.admin_shops()'),
  ('SELECT api.admin_update_shop(''60000000-0000-4000-8000-000000000001'', ''اسم جديد'')'),
  ('SELECT api.admin_merge_shop(''60000000-0000-4000-8000-000000000001'', ''60000000-0000-4000-8000-000000000002'')'),
  ('SELECT api.admin_numbers()');
GRANT ALL ON TABLE pg_temp.calls TO authenticated;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is((SELECT array_agg(DISTINCT pg_temp.code(q)) FROM pg_temp.calls), ARRAY['PT403'], 'a customer is refused by all seven');
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is((SELECT array_agg(DISTINCT pg_temp.code(q)) FROM pg_temp.calls), ARRAY['PT403'], 'so is a courier');
RESET ROLE;

-- Orders ---------------------------------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');

SELECT is(api.admin_orders('today')->'counts',
  '{"all": 10, "delivered": 2, "cancelled": 6, "refused": 1, "active": 1}'::jsonb,
  'today: cancelled holds cancelled, unavailable and failed; active is the one in the middle of a purchase');
SELECT is(
  ARRAY[(api.admin_orders('today')->'counts'->>'all')::int, (api.admin_orders('week')->'counts'->>'all')::int,
        (api.admin_orders('month')->'counts'->>'all')::int, (api.admin_orders('quarter')->'counts'->>'all')::int],
  ARRAY[10, 12, 15, 16], 'the periods grow: the first minute of the week is in, the minute before it is not');
SELECT is(
  jsonb_array_length(api.admin_orders('today', 'cancelled')->'orders'), 6, 'the state filter picks the group');
SELECT is((api.admin_orders('today', 'cancelled')->'counts'->>'all')::int, 10, 'and the counts ignore it');
SELECT is((api.admin_orders('today', 'delivered')->'orders'->0->>'code'), upper(left(pg_temp.id('d2')::text, 8)),
  'newest first, with the code the customer sees');
SELECT is((api.admin_orders('today')->'orders'->0->>'id')::uuid,
  (SELECT id FROM app.orders ORDER BY created_at DESC, id DESC LIMIT 1), 'the newest order is on top');
SELECT is(api.admin_orders('today', 'active')->'orders'->0->'ended_at', 'null'::jsonb, 'an order still going has no end');
SELECT is(api.admin_orders('today', 'active')->'orders'->0->'amount_piastres', 'null'::jsonb, 'and no amount yet');
SELECT is(
  (SELECT jsonb_build_object('minutes', e->'minutes', 'amount', e->'amount_piastres', 'reason', e->'end_reason',
                             'courier', e->>'courier_name', 'customer', e->>'customer_name', 'state', e->>'state')
   FROM jsonb_array_elements(api.admin_orders('today', 'delivered')->'orders') e WHERE (e->>'id')::uuid = pg_temp.id('d1')),
  '{"minutes": 31, "amount": 11000, "reason": null, "courier": "Dev Courier 1", "customer": "Dev Customer 1", "state": "delivered"}'::jsonb,
  'minutes run from asking to delivery, the amount is what was collected');
SELECT is(
  (SELECT e->'amount_piastres' FROM jsonb_array_elements(api.admin_orders('today', 'delivered')->'orders') e
   WHERE (e->>'id')::uuid = pg_temp.id('d2')), '9000'::jsonb, 'with nothing collected the amount is what was due');
SELECT is(
  (SELECT e->>'end_reason' FROM jsonb_array_elements(api.admin_orders('today', 'refused')->'orders') e), 'العميل رفض الاستلام',
  'an order that did not end well carries the last reason');

-- Paging: two pages cover the day without repeating.
SELECT is(jsonb_array_length(api.admin_orders('today', 'all', NULL, NULL, 4)->'orders'), 4, 'a page is as long as asked');
SELECT isnt(api.admin_orders('today', 'all', NULL, NULL, 4)->'next_before', 'null'::jsonb, 'with more behind it');
SELECT is(api.admin_orders('today', 'all', NULL, NULL, 100)->'next_before', 'null'::jsonb, 'and nothing behind the last page');
SELECT is(
  (SELECT count(DISTINCT e->>'id')::int FROM (
     SELECT jsonb_array_elements(api.admin_orders('today', 'all', NULL, NULL, 4)->'orders') e
     UNION ALL
     SELECT jsonb_array_elements(api.admin_orders('today', 'all', NULL,
       (api.admin_orders('today', 'all', NULL, NULL, 4)->>'next_before')::timestamptz, 4)->'orders')
     UNION ALL
     SELECT jsonb_array_elements(api.admin_orders('today', 'all', NULL,
       (api.admin_orders('today', 'all', NULL, (api.admin_orders('today', 'all', NULL, NULL, 4)->>'next_before')::timestamptz, 4)->>'next_before')::timestamptz, 4)->'orders')
   ) pages),
  10, 'three pages of four, four and two hold all ten once');

-- Search over the text, both names and the code, and the counts follow it.
SELECT is(
  ARRAY[jsonb_array_length(api.admin_orders('today', 'all', 'dev customer 2')->'orders'),
        jsonb_array_length(api.admin_orders('today', 'all', 'Courier 2')->'orders'),
        jsonb_array_length(api.admin_orders('today', 'all', lower(left(pg_temp.id('tl')::text, 8)))->'orders'),
        jsonb_array_length(api.admin_orders('today', 'all', 'جبنة')->'orders')],
  ARRAY[2, 1, 1, 1], 'a customer, a courier, a code, a word of the request');
SELECT is((api.admin_orders('today', 'all', 'dev customer 2')->'counts'->>'all')::int, 2, 'the counts follow the search');

SELECT is(pg_temp.code('SELECT api.admin_orders(''year'')'), 'PT400', 'an unknown period is refused');
SELECT throws_ok($$SELECT api.admin_orders('today', 'sideways')$$, 'PT400', 'invalid_payload:state', 'and an unknown state');
SELECT throws_ok($$SELECT api.admin_orders('today', 'all', NULL, NULL, 0)$$, 'PT400', 'invalid_payload:limit', 'and a page of none');
RESET ROLE;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000091');
SELECT is(api.admin_orders('quarter')->'counts', '{"all": 1, "delivered": 0, "cancelled": 0, "refused": 0, "active": 1}'::jsonb,
  'the other city sees its one order and none of ours');
SELECT throws_ok(format($$SELECT api.admin_order_timeline(%L)$$, pg_temp.id('d1')), 'PT404', 'not_found', 'and not our order''s timeline');
RESET ROLE;

-- Timeline -------------------------------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (SELECT array_agg(e->>'action' ORDER BY o) FROM jsonb_array_elements(api.admin_order_timeline(pg_temp.id('tl'))->'events') WITH ORDINALITY t(e, o)),
  ARRAY['create_order', 'start_review', 'approve', 'offer', 'accept_offer', 'arrive_at_source'],
  'the events come oldest first');
SELECT is(api.admin_order_timeline(pg_temp.id('tl'))->'events'->1->>'actor_name', 'Dev Admin 1', 'with who did it');
SELECT is(api.admin_order_timeline(pg_temp.id('tl'))->'events'->0->>'actor_role', 'customer', 'and in what role');
SELECT is(
  -- customer_id, customer_blocked and fine came with automatic dispatch and are checked in 17_auto_dispatch.
  (api.admin_order_timeline(pg_temp.id('tl'))->'order') - ARRAY['created_at', 'customer_id', 'customer_blocked', 'fine'],
  jsonb_build_object(
    'id', pg_temp.id('tl'), 'code', upper(left(pg_temp.id('tl')::text, 8)), 'state', 'at_source',
    'request_text', 'عيش وجبنة', 'purchase_place_text', NULL, 'customer_name', 'Dev Customer 2',
    'customer_phone', (SELECT phone FROM app.profiles WHERE id = '30000000-0000-4000-8000-000000000012'),
    'courier_name', 'Dev Courier 1',
    'address', (SELECT concat_ws('، ', street, landmark) FROM app.addresses WHERE id = '40000000-0000-4000-8000-000000000003'),
    'budget_piastres', 8000, 'delivery_fee_piastres', (SELECT delivery_fee_piastres FROM app.orders WHERE id = pg_temp.id('tl')),
    'quoted_price_piastres', NULL, 'approved_price_piastres', NULL, 'amount_due_piastres', NULL,
    'collected_piastres', NULL, 'payment_method', 'cash', 'drop_moved', false),
  'the order block, with the address on one line');
SELECT is(api.admin_order_timeline(pg_temp.id('tl'))->'shop',
  '{"id": "60000000-0000-4000-8000-000000000002", "name": "فرن السلام"}'::jsonb, 'the shop the courier said');
SELECT is(
  (SELECT array_agg(e->>'kind' || ' ' || (e->>'path' = 'orders/' || pg_temp.id('tl') || '/' || (e->>'kind') || '.jpg')::text ORDER BY o)
   FROM jsonb_array_elements(api.admin_order_timeline(pg_temp.id('tl'))->'photos') WITH ORDINALITY t(e, o)),
  ARRAY['request true', 'price true', 'receipt true'], 'the photos by their storage paths, in the order they came');
SELECT is(api.admin_order_timeline(pg_temp.id('c1'))->'shop', 'null'::jsonb, 'no shop said, none shown');
SELECT is(api.admin_order_timeline(pg_temp.id('c1'))->'photos', '[]'::jsonb, 'and no photos');
SELECT throws_ok($$SELECT api.admin_order_timeline('99999999-0000-4000-8000-000000000000')$$, 'PT404', 'not_found', 'an unknown id');

-- Couriers -------------------------------------------------------------------------------------------------

RESET ROLE;
INSERT INTO app.shifts (city_id, courier_id) VALUES ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000022');
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');

SELECT is(
  (SELECT jsonb_object_agg(e->>'name', e->>'state') FROM jsonb_array_elements(api.admin_courier_stats('today')->'couriers') e),
  '{"Dev Courier 1": "busy", "Dev Courier 2": "free"}'::jsonb, 'busy with an order, free on shift');
SELECT is(
  (SELECT e - 'courier_id' - 'name' - 'state' FROM jsonb_array_elements(api.admin_courier_stats('today')->'couriers') e WHERE e->>'name' = 'Dev Courier 1'),
  '{"delivered": 2, "avg_delivery_minutes": 22, "offers": 1, "offers_accepted": 1, "fees_piastres": 3000, "collected_piastres": 11000}'::jsonb,
  'courier 1: two delivered in 31 and 13 minutes, the fees, what was collected');
SELECT is(
  (SELECT e - 'courier_id' - 'name' - 'state' FROM jsonb_array_elements(api.admin_courier_stats('today')->'couriers') e WHERE e->>'name' = 'Dev Courier 2'),
  '{"delivered": 0, "avg_delivery_minutes": null, "offers": 4, "offers_accepted": 1, "fees_piastres": 0, "collected_piastres": 0}'::jsonb,
  'courier 2: four offers, one taken');
SELECT is(api.admin_courier_stats('today')->'summary',
  jsonb_build_object('couriers', (SELECT count(*) FROM app.couriers WHERE city_id = '10000000-0000-4000-8000-000000000001' AND active),
    'on_shift', 2, 'free', 1, 'avg_accept_seconds', 60, 'accept_ratio', 0.5, 'collected_piastres', 11000),
  'the summary: a minute on average to accept, half of the answered offers taken');
SELECT is(
  (SELECT e->>'delivered' FROM jsonb_array_elements(api.admin_courier_stats('week')->'couriers') e WHERE e->>'name' = 'Dev Courier 1'),
  '3', 'the week adds yesterday');
SELECT is(
  (SELECT e->>'collected_piastres' FROM jsonb_array_elements(api.admin_courier_stats('week')->'couriers') e WHERE e->>'name' = 'Dev Courier 1'),
  '19000', 'and what it collected');

RESET ROLE;
UPDATE app.shifts SET ended_at = now() WHERE courier_id = '30000000-0000-4000-8000-000000000022';
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (SELECT array_agg(e->>'name' || ' ' || (e->>'state') ORDER BY o) FROM jsonb_array_elements(api.admin_courier_stats('today')->'couriers') WITH ORDINALITY t(e, o)),
  ARRAY['Dev Courier 1 busy', 'Dev Courier 2 off'], 'without a shift a courier is off, and the ones at work come first');
SELECT is((api.admin_courier_stats('today')->'summary'->>'free')::int, 0, 'nobody is free then');
SELECT throws_ok($$SELECT api.admin_courier_stats('decade')$$, 'PT400', 'invalid_payload:period', 'an unknown period is refused');
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000091');
SELECT is((api.admin_courier_stats('today')->'summary'->>'couriers')::int, 1, 'the other city counts its own courier only');
RESET ROLE;

-- Shops ----------------------------------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(api.admin_shops()->'counts', '{"all": 3, "unconfirmed": 2, "new": 2}'::jsonb,
  'three live shops of the city; one is old, one is turned off, one is another city''s');
SELECT is((SELECT array_agg(e->>'name' ORDER BY o) FROM jsonb_array_elements(api.admin_shops()->'shops') WITH ORDINALITY t(e, o)),
  ARRAY['مخبز الأمانة', 'فرن السلام', 'بقالة الهدى'], 'most purchases first');
SELECT is((SELECT array_agg(e->>'name' ORDER BY o) FROM jsonb_array_elements(api.admin_shops('unconfirmed')->'shops') WITH ORDINALITY t(e, o)),
  ARRAY['مخبز الأمانة', 'بقالة الهدى'], 'the ones nobody confirmed');
SELECT is((SELECT array_agg(e->>'name' ORDER BY o) FROM jsonb_array_elements(api.admin_shops('new')->'shops') WITH ORDINALITY t(e, o)),
  ARRAY['مخبز الأمانة', 'فرن السلام'], 'the ones made this week');
SELECT is((SELECT array_agg(e->>'name') FROM jsonb_array_elements(api.admin_shops('all', 'الهدي')->'shops') e),
  ARRAY['بقالة الهدى'], 'a name is found however it is spelled');
SELECT is((api.admin_shops('all', 'الهدي')->'counts'->>'all')::int, 1, 'and the counts follow the search');
SELECT is(
  (SELECT e - 'id' - 'created_at' - 'last_purchase_at' FROM jsonb_array_elements(api.admin_shops('all')->'shops') e WHERE e->>'name' = 'مخبز الأمانة'),
  '{"name": "مخبز الأمانة", "category": "bakery", "lat": 30.53, "lng": 31.345, "source": "purchase", "confirmed": false,
    "active": true, "purchases": 2, "also_sells": [], "added_by_name": "Dev Courier 1"}'::jsonb,
  'a shop as listed');
SELECT isnt((SELECT e->'last_purchase_at' FROM jsonb_array_elements(api.admin_shops('all')->'shops') e WHERE e->>'name' = 'مخبز الأمانة'),
  'null'::jsonb, 'with its last purchase');
SELECT is((SELECT e->'added_by_name' FROM jsonb_array_elements(api.admin_shops('all')->'shops') e WHERE e->>'name' = 'بقالة الهدى'),
  'null'::jsonb, 'open data has nobody who added it');
SELECT throws_ok($$SELECT api.admin_shops('everything')$$, 'PT400', 'invalid_payload:filter', 'an unknown filter is refused');
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000091');
SELECT is((api.admin_shops()->'counts'->>'all')::int, 1, 'the other city sees its own shop');
RESET ROLE;

-- Editing a shop -------------------------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (SELECT jsonb_build_object('name', r->>'name', 'category', r->>'category')
   FROM (SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', '  بقالة الهدى الجديدة ', 'bakery') r) x),
  '{"name": "بقالة الهدى الجديدة", "category": "bakery"}'::jsonb, 'a rename and a new kind');
SELECT is(
  (SELECT jsonb_build_object('lat', r->'lat', 'lng', r->'lng')
   FROM (SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', NULL, NULL, 30.5201, 31.3401) r) x),
  '{"lat": 30.5201, "lng": 31.3401}'::jsonb, 'a move answers the new place');
RESET ROLE;
SELECT is(
  (SELECT ARRAY[round(extensions.ST_Y(point)::numeric, 4), round(extensions.ST_Y(origin_point)::numeric, 4)]
   FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000001'),
  ARRAY[30.5201, 30.5201], 'the place a person gave is where the shop was first put');
SELECT is(
  (SELECT source || '/' || confirmed FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000001'),
  'person/true', 'a moved shop is the office''s now: purchases no longer pull it away');
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok($$SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', NULL, NULL, 10, 10)$$,
  'PT422', 'guard_failed:outside_city', 'a place outside the city is refused');
SELECT throws_ok($$SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', NULL, NULL, 30.52, NULL)$$,
  'PT400', 'invalid_payload:point', 'a latitude without a longitude');
SELECT throws_ok($$SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001')$$,
  'PT400', 'invalid_payload:body', 'nothing to change');
SELECT throws_ok($$SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', 'x')$$,
  'PT400', 'invalid_payload:name', 'a name too short');
SELECT throws_ok($$SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', NULL, 'spaceship')$$,
  'PT400', 'invalid_payload:category', 'a kind nobody knows');
SELECT throws_ok($$SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000004', 'اسم جديد')$$,
  'PT404', 'not_found', 'another city''s shop');
SELECT is(api.admin_update_shop('60000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, true)->>'confirmed', 'true', 'confirming');
SELECT is((api.admin_shops()->'counts'->>'unconfirmed')::int, 1, 'takes it off the list of the unconfirmed');
SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, NULL, false);
SELECT is((api.admin_shops()->'counts'->>'all')::int, 2, 'turned off, it leaves the list');
SELECT api.admin_update_shop('60000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, NULL, true);
SELECT is((api.admin_shops()->'counts'->>'all')::int, 3, 'and turned on, it is back');

-- Merging --------------------------------------------------------------------------------------------------

SELECT is(
  (SELECT jsonb_build_object('id', r->>'id', 'purchases', r->'purchases')
   FROM (SELECT api.admin_merge_shop('60000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000002') r) x),
  '{"id": "60000000-0000-4000-8000-000000000002", "purchases": 3}'::jsonb, 'the kept shop has its own purchase and the two it took');
RESET ROLE;
SELECT is((SELECT active FROM app.shops WHERE id = '60000000-0000-4000-8000-000000000003'), false, 'the other is turned off');
SELECT is((SELECT count(*)::int FROM app.shop_purchases WHERE shop_id = '60000000-0000-4000-8000-000000000003'), 0,
  'and has no purchases left');
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok($$SELECT api.admin_merge_shop('60000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000002')$$,
  'PT404', 'not_found', 'a shop already turned off cannot be merged');
SELECT throws_ok($$SELECT api.admin_merge_shop('60000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000002')$$,
  'PT400', 'invalid_payload:into', 'nor a shop into itself');
SELECT throws_ok($$SELECT api.admin_merge_shop('60000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000004')$$,
  'PT404', 'not_found', 'nor into another city''s');
RESET ROLE;
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000091');
SELECT throws_ok($$SELECT api.admin_merge_shop('60000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000004')$$,
  'PT404', 'not_found', 'another city''s admin cannot take ours');
RESET ROLE;

-- Numbers --------------------------------------------------------------------------------------------------

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(api.admin_numbers('week')->'totals',
  '{"orders": 12, "delivered": 3, "delivered_ratio": 0.25, "avg_minutes": 21, "fees_piastres": 4500}'::jsonb,
  'the week: twelve asked, three delivered, 31, 13 and 20 minutes');
SELECT is(api.admin_numbers('week')->'previous',
  '{"orders": 2, "delivered": 1, "delivered_ratio": 0.5, "avg_minutes": 20, "fees_piastres": 1000}'::jsonb,
  'the seven days before it');
SELECT is(
  (SELECT array_agg((e->>'orders')::int ORDER BY o) FROM jsonb_array_elements(api.admin_numbers('week')->'per_day') WITH ORDINALITY t(e, o)),
  ARRAY[1, 0, 0, 0, 0, 1, 10], 'every day of the week, the empty ones as zero');
SELECT is(api.admin_numbers('week')->'per_day'->6->>'day', to_char((now() AT TIME ZONE 'Africa/Cairo')::date, 'YYYY-MM-DD'),
  'ending today in Cairo');
SELECT is(jsonb_array_length(api.admin_numbers('quarter')->'per_day'), 90, 'a quarter is ninety rows');
SELECT is(
  (SELECT array_agg(e->>'stage' || '=' || (e->>'minutes') ORDER BY o) FROM jsonb_array_elements(api.admin_numbers('week')->'stages') WITH ORDINALITY t(e, o)),
  ARRAY['review=2.0', 'to_accept=2.0', 'to_shop=5.0', 'buying=6.0', 'to_customer=7.0'],
  'the stages average the orders that have both ends');
SELECT is((api.admin_numbers('week')->>'dearer_ratio')::numeric, 0.333, 'one of three delivered orders cost more than the budget');
SELECT is(
  (SELECT e->>'orders' FROM jsonb_array_elements(api.admin_numbers('week')->'by_hour') e
   WHERE (e->>'weekday')::int = extract(dow FROM (now() AT TIME ZONE 'Africa/Cairo')::date - 1)::int AND (e->>'hour')::int = 10),
  '1', 'yesterday at ten in Cairo: one order');
SELECT is((SELECT sum((e->>'orders')::int)::int FROM jsonb_array_elements(api.admin_numbers('week')->'by_hour') e), 12,
  'and every order is in some cell');
SELECT is(
  (SELECT jsonb_agg(jsonb_build_array(e->>'reason', e->'orders') ORDER BY o) FROM jsonb_array_elements(api.admin_numbers('week')->'not_completed') WITH ORDINALITY t(e, o)),
  '[["customer_cancelled", 2], ["office_cancelled", 2], ["failed", 1], ["over_budget", 1], ["refused", 1], ["unavailable", 1]]'::jsonb,
  'why orders did not finish, the most first');
SELECT is(
  ARRAY[(api.admin_numbers('week')->'totals'->>'orders')::int, (api.admin_numbers('month')->'totals'->>'orders')::int,
        (api.admin_numbers('quarter')->'totals'->>'orders')::int],
  ARRAY[12, 15, 16], 'a month and a quarter reach back further');
SELECT throws_ok($$SELECT api.admin_numbers('today')$$, 'PT400', 'invalid_payload:period', 'today is not a period for numbers');
RESET ROLE;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000091');
SELECT is(api.admin_numbers('week')->'totals',
  '{"orders": 1, "delivered": 0, "delivered_ratio": 0, "avg_minutes": null, "fees_piastres": 0}'::jsonb,
  'the other city counts its own order');
SELECT is((SELECT array_agg(e->'minutes') FROM jsonb_array_elements(api.admin_numbers('week')->'stages') e),
  ARRAY['null', 'null', 'null', 'null', 'null']::jsonb[], 'with no delivered orders the stages have no minutes');
SELECT is(api.admin_numbers('week')->'dearer_ratio', 'null'::jsonb, 'and nothing was dearer');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
