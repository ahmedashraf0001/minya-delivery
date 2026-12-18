BEGIN;
SELECT plan(38);

-- Orders here go through the office; the automatic path is tested in 17_auto_dispatch.
UPDATE app.settings SET auto_dispatch = false;

CREATE FUNCTION pg_temp.act_as(p_user_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END;
$$;

CREATE FUNCTION pg_temp.act_as_anon()
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  EXECUTE 'SET LOCAL ROLE anon';
END;
$$;

CREATE FUNCTION pg_temp.reset_actor()
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
END;
$$;

CREATE TEMP TABLE pg_temp.ctx (k text PRIMARY KEY, v text);
GRANT ALL ON TABLE pg_temp.ctx TO authenticated, service_role;

-- 1. settings.courier_speed_kmh column, default 20, range 5..60
SELECT has_column('app', 'settings', 'courier_speed_kmh', 'app.settings has courier_speed_kmh');
SELECT is(
  (SELECT courier_speed_kmh FROM app.settings WHERE city_id = '10000000-0000-4000-8000-000000000001'),
  20,
  'seeded city settings defaults courier_speed_kmh to 20'
);
SELECT throws_ok(
  $$UPDATE app.settings SET courier_speed_kmh = 4 WHERE city_id = '10000000-0000-4000-8000-000000000001'$$,
  '23514', NULL,
  'courier_speed_kmh rejects values below 5'
);
SELECT throws_ok(
  $$UPDATE app.settings SET courier_speed_kmh = 61 WHERE city_id = '10000000-0000-4000-8000-000000000001'$$,
  '23514', NULL,
  'courier_speed_kmh rejects values above 60'
);

-- 2. Private storage bucket order-photos with 2 MB limit, allowed MIME types, and no anon/authenticated policies
SELECT is(
  (
    SELECT (
      public = false
      AND file_size_limit = 2097152
      AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
    )
    FROM storage.buckets
    WHERE id = 'order-photos'
  ),
  true,
  'order-photos bucket is private with 2 MB limit and jpeg/png/webp mime types'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename IN ('buckets', 'objects')
      AND (roles @> ARRAY['anon']::name[] OR roles @> ARRAY['authenticated']::name[])
  ),
  0,
  'storage.buckets and storage.objects have no policies for anon or authenticated'
);

-- 3. api.customer_service(): first-order limit before delivered, max_order after delivered, non-customer gets 403
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  api.customer_service(),
  jsonb_build_object(
    'city_id', '10000000-0000-4000-8000-000000000001'::uuid,
    'city_name', 'Dev City Box',
    'payment_methods', jsonb_build_array('cash'),
    'max_budget_piastres', 20000,
    'courier_speed_kmh', 20
  ),
  'customer_service returns first_order_max_piastres before any delivered order'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.customer_service()$$,
  'PT403', 'transition_not_allowed',
  'admin gets PT403 from api.customer_service'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.customer_service()$$,
  'PT403', 'transition_not_allowed',
  'courier gets PT403 from api.customer_service'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as_anon();
SELECT throws_ok(
  $$SELECT api.customer_service()$$,
  '42501', NULL,
  'anon cannot execute api.customer_service'
);
SELECT pg_temp.reset_actor();

-- 4. api.check_service_zone(): inside, on the edge, outside, inactive zone, wrong role
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  api.check_service_zone('10000000-0000-4000-8000-000000000001', 30.52, 31.34),
  jsonb_build_object('inside', true, 'zone_name', 'Dev Central Zone', 'delivery_fee_piastres', 1500),
  'check_service_zone returns inside=true for point inside active zone'
);
SELECT is(
  api.check_service_zone('10000000-0000-4000-8000-000000000001', 30.50, 31.32),
  jsonb_build_object('inside', true, 'zone_name', 'Dev Central Zone', 'delivery_fee_piastres', 1500),
  'check_service_zone returns inside=true for point on the edge of active zone'
);
SELECT is(
  api.check_service_zone('10000000-0000-4000-8000-000000000001', 30.52, 31.38),
  jsonb_build_object('inside', false),
  'check_service_zone returns inside=false for point outside active zone (even in inactive zone)'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.check_service_zone('10000000-0000-4000-8000-000000000001', 30.52, 31.34)$$,
  'PT403', 'transition_not_allowed',
  'courier gets PT403 from api.check_service_zone'
);
SELECT pg_temp.reset_actor();

-- 5. api.list_customer_addresses(): own addresses only, zone_name/fee null outside active zone, wrong role 403
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  jsonb_array_length((api.list_customer_addresses())->'addresses'),
  2,
  'customer 1 sees only their 2 own addresses (customer 2 address unreachable)'
);
SELECT is(
  (
    SELECT elem->'zone_name'
    FROM jsonb_array_elements((api.list_customer_addresses())->'addresses') elem
    WHERE elem->>'id' = '40000000-0000-4000-8000-000000000002'
  ),
  'null'::jsonb,
  'outside-zone address has null zone_name'
);
SELECT is(
  (
    SELECT elem->'delivery_fee_piastres'
    FROM jsonb_array_elements((api.list_customer_addresses())->'addresses') elem
    WHERE elem->>'id' = '40000000-0000-4000-8000-000000000002'
  ),
  'null'::jsonb,
  'outside-zone address has null delivery_fee_piastres'
);
SELECT is(
  (
    SELECT elem->'point'
    FROM jsonb_array_elements((api.list_customer_addresses())->'addresses') elem
    WHERE elem->>'id' = '40000000-0000-4000-8000-000000000001'
  ),
  jsonb_build_object('lat', 30.52, 'lng', 31.34),
  'address point is formatted as {lat, lng}'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.list_customer_addresses()$$,
  'PT403', 'transition_not_allowed',
  'admin gets PT403 from api.list_customer_addresses'
);
SELECT pg_temp.reset_actor();

-- 6. api.prepare_order_upload(): returns uuid_v5(uid, key), refuses existing order with PT409, wrong role PT403
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
INSERT INTO pg_temp.ctx (k, v) VALUES ('idem1', gen_random_uuid()::text);
INSERT INTO pg_temp.ctx (k, v)
SELECT 'expected_oid', (api.prepare_order_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem1')))->>'order_id';

SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 'expected_oid'),
  extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000011'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem1'))::text,
  'prepare_order_upload returns uuid_v5(customer_id, idempotency_key)'
);

-- Create order with photo attachment and purchase point
INSERT INTO pg_temp.ctx (k, v)
SELECT 'o1', (api.create_order(
  (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem1'),
  '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  'Customer API photo order',
  12000,
  'cash',
  'Minya Market',
  31.345,
  30.525,
  ARRAY['orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'expected_oid') || '/11111111-1111-4111-8111-111111111111.jpg']::text[],
  NULL
))->>'id';

SELECT throws_ok(
  $$SELECT api.prepare_order_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem1'))$$,
  'PT409', 'order_already_exists',
  'prepare_order_upload refuses an order that already exists with PT409'
);

-- 7. order_detail for customer returns address_point, purchase_point, and photo_items with kind
SELECT is(
  (
    SELECT (
      extensions.ST_Y(address_point) = 30.52
      AND extensions.ST_X(address_point) = 31.34
      AND extensions.ST_Y(purchase_point) = 30.525
      AND extensions.ST_X(purchase_point) = 31.345
      AND photo_items = jsonb_build_array(
        jsonb_build_object(
          'path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'expected_oid') || '/11111111-1111-4111-8111-111111111111.jpg',
          'kind', 'request'
        )
      )
    )
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'))
  ),
  true,
  'customer order_detail returns address_point, purchase_point, and photo_items with kind'
);
SELECT pg_temp.reset_actor();

-- Another customer gets 0 rows (points and photos unreachable)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT is(
  (SELECT count(*)::int FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'))),
  0,
  'another customer gets 0 rows from order_detail (order, points, photos unreachable)'
);
SELECT pg_temp.reset_actor();

-- Admin fields unchanged + gets photo_items with kind
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (
    SELECT (
      address_point IS NULL
      AND purchase_point IS NULL
      AND customer_phone = '+201000000011'
      AND photo_items = jsonb_build_array(
        jsonb_build_object(
          'path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'expected_oid') || '/11111111-1111-4111-8111-111111111111.jpg',
          'kind', 'request'
        )
      )
    )
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'))
  ),
  true,
  'admin order_detail keeps address_point/purchase_point NULL and returns photo_items with kind'
);
SELECT pg_temp.reset_actor();

-- Advance order through offer -> accept -> delivered to verify courier fields + first-order limit change
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, 'courier 1 starts shift');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1');
BEGIN
  PERFORM api.order_command(v_id, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

-- Courier while offered: photo_items is empty
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (SELECT photo_items FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'))),
  '[]'::jsonb,
  'courier order_detail hides photo_items while offered'
);

DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1');
BEGIN
  PERFORM api.order_command(v_id, 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
END $$;

-- Courier while accepted: gets photo_items with kind and points
SELECT is(
  (
    SELECT (
      address_point IS NOT NULL
      AND purchase_point IS NOT NULL
      AND photo_items = jsonb_build_array(
        jsonb_build_object(
          'path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'expected_oid') || '/11111111-1111-4111-8111-111111111111.jpg',
          'kind', 'request'
        )
      )
    )
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'))
  ),
  true,
  'courier order_detail exposes photo_items with kind and points when accepted'
);

-- Deliver order
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1');
BEGIN
  PERFORM api.order_command(v_id, 'arrive_at_source', 5, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'enter_price', 6, gen_random_uuid(), '{"quoted_price_piastres":11000}'::jsonb);
  PERFORM api.order_command(v_id, 'approve_price', 7, gen_random_uuid(), '{"by":"phone"}'::jsonb);
  PERFORM api.order_command(v_id, 'mark_purchased', 8, gen_random_uuid(), jsonb_build_object('receipt_attachment_path', 'orders/' || v_id::text || '/r.jpg'));
  PERFORM api.order_command(v_id, 'start_delivery', 9, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'arrive_at_customer', 10, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'mark_delivered', 11, gen_random_uuid(), '{"collected_piastres":12500}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

-- After delivered order, customer_service returns max_order_piastres (50000) instead of first_order_max_piastres (20000)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  ((api.customer_service())->>'max_budget_piastres')::bigint,
  50000::bigint,
  'customer_service raises max_budget_piastres to max_order_piastres after a delivered order'
);
SELECT pg_temp.reset_actor();

-- 8. Orphan photo listing function: service_role only, returns unattached objects >24h old
--    and skips files whose order_id exists in app.orders (C5)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.list_orphan_order_photos()$$,
  '42501', NULL,
  'authenticated cannot execute api.list_orphan_order_photos'
);
SELECT pg_temp.reset_actor();

INSERT INTO storage.objects (bucket_id, name, created_at)
VALUES
  ('order-photos', 'orders/00000000-0000-4000-8000-000000000099/orphan-old.jpg', now() - interval '25 hours'),
  ('order-photos', 'orders/00000000-0000-4000-8000-000000000099/orphan-new.jpg', now() - interval '1 hour'),
  -- Attached to existing order o1
  ('order-photos', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'expected_oid') || '/11111111-1111-4111-8111-111111111111.jpg', now() - interval '30 hours'),
  -- Unattached file under existing order o1 -> MUST be skipped (order exists)
  ('order-photos', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'expected_oid') || '/unattached-same-order.jpg', now() - interval '30 hours');

DO $$
DECLARE v_orphans text[];
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';
  v_orphans := api.list_orphan_order_photos(50);
  INSERT INTO pg_temp.ctx VALUES ('orphans', array_to_string(v_orphans, ','));
  EXECUTE 'RESET ROLE';
END $$;

SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 'orphans'),
  'orders/00000000-0000-4000-8000-000000000099/orphan-old.jpg',
  'api.list_orphan_order_photos skips files whose order exists and returns only true orphans >24h'
);

-- 9. C2: order_detail after mark_purchased includes both request and receipt kinds
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (
    -- Sorted: both rows share one transaction's created_at, so their order in the list is by random id.
    SELECT jsonb_agg(elem->>'kind' ORDER BY elem->>'kind')
    FROM jsonb_array_elements((SELECT photo_items FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')))) elem
  ),
  '["receipt", "request"]'::jsonb,
  'order_detail photo_items preserves request and receipt kinds'
);

-- 10. C3: customer sends at most 3 request photos; admin up to 10
INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_c3_cust_4', gen_random_uuid()::text);
SELECT throws_ok(
  $$
  SELECT api.create_order(
    (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_c3_cust_4'),
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'Customer 4 photos',
    5000,
    'cash',
    NULL, NULL, NULL,
    ARRAY['a','b','c','d']::text[],
    NULL
  )
  $$,
  'PT400', 'invalid_payload:request_attachment_paths',
  'C3: customer with 4 request photos is rejected with PT400'
);

INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_c3_cust_3', gen_random_uuid()::text);
SELECT ok(
  (
    SELECT (api.create_order(
      (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_c3_cust_3'),
      '10000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000001',
      'Customer 3 photos',
      5000,
      'cash',
      NULL, NULL, NULL,
      ARRAY[
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000011'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem_c3_cust_3'))::text || '/1.jpg',
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000011'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem_c3_cust_3'))::text || '/2.jpg',
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000011'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem_c3_cust_3'))::text || '/3.jpg'
      ]::text[],
      NULL
    ))->>'id' IS NOT NULL
  ),
  'C3: customer with 3 request photos succeeds'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_c3_admin_4', gen_random_uuid()::text);
SELECT ok(
  (
    SELECT (api.create_order(
      (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_c3_admin_4'),
      '10000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000001',
      'Admin 4 photos',
      5000,
      'cash',
      NULL, NULL, NULL,
      ARRAY[
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000001'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem_c3_admin_4'))::text || '/1.jpg',
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000001'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem_c3_admin_4'))::text || '/2.jpg',
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000001'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem_c3_admin_4'))::text || '/3.jpg',
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000001'::uuid, (SELECT v FROM pg_temp.ctx WHERE k = 'idem_c3_admin_4'))::text || '/4.jpg'
      ]::text[],
      '30000000-0000-4000-8000-000000000011'
    ))->>'id' IS NOT NULL
  ),
  'C3: admin with 4 request photos succeeds'
);

INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_c3_admin_11', gen_random_uuid()::text);
SELECT throws_ok(
  $$
  SELECT api.create_order(
    (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_c3_admin_11'),
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'Admin 11 photos',
    5000,
    'cash',
    NULL, NULL, NULL,
    ARRAY['1','2','3','4','5','6','7','8','9','10','11']::text[],
    '30000000-0000-4000-8000-000000000011'
  )
  $$,
  'PT400', 'invalid_payload:request_attachment_paths',
  'C3: admin with 11 request photos is rejected with PT400'
);
SELECT pg_temp.reset_actor();

-- 11. C5: pending upload quotas (max 10 per order_id, max 30 per user -> PT429)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_q1', gen_random_uuid()::text);
DO $$
DECLARE v_k uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_q1');
BEGIN
  FOR i IN 1..10 LOOP
    PERFORM api.prepare_order_upload(v_k);
  END LOOP;
END $$;

SELECT throws_ok(
  $$SELECT api.prepare_order_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_q1'))$$,
  'PT429', 'rate_limited',
  'C5: 11th waiting upload for the same order_id raises PT429 rate_limited'
);

-- Fill remaining 20 slots across 2 more distinct order_ids (total 30 for customer 2)
INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_q2', gen_random_uuid()::text);
INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_q3', gen_random_uuid()::text);
INSERT INTO pg_temp.ctx (k, v) VALUES ('idem_q4', gen_random_uuid()::text);
DO $$
DECLARE
  v_k2 uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_q2');
  v_k3 uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_q3');
BEGIN
  FOR i IN 1..10 LOOP
    PERFORM api.prepare_order_upload(v_k2);
    PERFORM api.prepare_order_upload(v_k3);
  END LOOP;
END $$;

SELECT throws_ok(
  $$SELECT api.prepare_order_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'idem_q4'))$$,
  'PT429', 'rate_limited',
  'C5: 31st waiting upload for the same user raises PT429 rate_limited'
);

-- Customer 2 still has first_order_max_piastres (20000)
SELECT is(
  ((api.customer_service())->>'max_budget_piastres')::bigint,
  20000::bigint,
  'other customer without delivered order still gets first_order_max_piastres'
);
SELECT pg_temp.reset_actor();

SELECT * FROM finish();
ROLLBACK;
