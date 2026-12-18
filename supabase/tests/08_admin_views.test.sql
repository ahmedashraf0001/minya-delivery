BEGIN;
SELECT plan(23);

-- Orders here go through the office; the automatic path is tested in 17_auto_dispatch.
UPDATE app.settings SET auto_dispatch = false;

CREATE FUNCTION pg_temp.act_as(p_user_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END;
$$;

CREATE FUNCTION pg_temp.reset_actor()
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
END;
$$;

CREATE TEMP TABLE pg_temp.ctx (k text PRIMARY KEY, v text);
GRANT ALL ON TABLE pg_temp.ctx TO authenticated;

-- Schema contract checks
SELECT has_column('api', 'admin_order_queue', 'address_lat', 'admin_order_queue has address_lat');
SELECT has_column('api', 'admin_order_queue', 'address_lng', 'admin_order_queue has address_lng');
SELECT has_column('api', 'admin_order_queue', 'purchase_lat', 'admin_order_queue has purchase_lat');
SELECT has_column('api', 'admin_order_queue', 'purchase_lng', 'admin_order_queue has purchase_lng');
SELECT has_column('api', 'admin_order_queue', 'offer_expires_at', 'admin_order_queue has offer_expires_at');
SELECT has_view('api', 'admin_couriers', 'api.admin_couriers view exists');
SELECT is(
  (
    SELECT array_agg(column_name::text ORDER BY ordinal_position)
    FROM information_schema.columns
    WHERE table_schema = 'api' AND table_name = 'admin_couriers'
  ),
  ARRAY[
    'courier_id',
    'name',
    'phone',
    'partner_name',
    'on_shift',
    'shift_started_at',
    'current_order_id'
  ]::text[],
  'api.admin_couriers has exact required columns and no live position columns'
);

-- Seed a second city with its own admin, customer, partner, courier, address, and order
DO $$
DECLARE
  v_city2_id    uuid := '10000000-0000-4000-8000-000000000002';
  v_zone2_id    uuid := '10000000-0000-4000-8000-000000000021';
  v_partner_c2  uuid := '20000000-0000-4000-8000-000000000099';
  v_admin_c2    uuid := '30000000-0000-4000-8000-000000000091';
  v_cust_c2     uuid := '30000000-0000-4000-8000-000000000092';
  v_cour_c2     uuid := '30000000-0000-4000-8000-000000000093';
  v_addr_c2     uuid := '40000000-0000-4000-8000-000000000091';
BEGIN
  INSERT INTO app.cities (id, name, slug, bounds, active)
  VALUES (
    v_city2_id,
    'Second City Box',
    'second-city',
    extensions.ST_SetSRID(
      extensions.ST_MakePolygon(
        extensions.ST_GeomFromText('LINESTRING(30.70 28.05, 30.80 28.05, 30.80 28.15, 30.70 28.15, 30.70 28.05)')
      ),
      4326
    ),
    true
  );

  INSERT INTO app.settings (city_id, max_order_piastres, first_order_max_piastres, offer_timeout_seconds, enabled_payment_methods)
  VALUES (v_city2_id, 50000, 20000, 45, ARRAY['cash']::text[]);

  INSERT INTO app.zones (id, city_id, name, geom, delivery_fee_piastres, active)
  VALUES (
    v_zone2_id,
    v_city2_id,
    'Second Central Zone',
    extensions.ST_SetSRID(
      extensions.ST_MakePolygon(
        extensions.ST_GeomFromText('LINESTRING(30.72 28.07, 30.78 28.07, 30.78 28.13, 30.72 28.13, 30.72 28.07)')
      ),
      4326
    ),
    1500,
    true
  );

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, phone, phone_confirmed_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (v_admin_c2, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin_c2@dev.local', '201000000091', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Admin"}',    now(), now()),
    (v_cust_c2,  '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'cust_c2@dev.local',  '201000000092', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Customer"}', now(), now()),
    (v_cour_c2,  '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'cour_c2@dev.local',  '201000000093', now(), '', '', '', '', '', '', '', '', '{}', '{"name":"City2 Courier"}',  now(), now());

  UPDATE app.profiles SET city_id = v_city2_id WHERE id IN (v_admin_c2, v_cust_c2, v_cour_c2);
  UPDATE app.profiles SET role = 'admin' WHERE id = v_admin_c2;
  UPDATE app.profiles SET role = 'courier' WHERE id = v_cour_c2;

  INSERT INTO app.partners (id, city_id, name, active)
  VALUES (v_partner_c2, v_city2_id, 'City2 Partner', true);

  INSERT INTO app.couriers (id, city_id, partner_id, active)
  VALUES (v_cour_c2, v_city2_id, v_partner_c2, true);

  INSERT INTO app.addresses (id, city_id, customer_id, point, street, landmark)
  VALUES (
    v_addr_c2, v_city2_id, v_cust_c2,
    extensions.ST_SetSRID(extensions.ST_MakePoint(30.75, 28.10), 4326),
    'City2 Main St', 'Near City2 Tower'
  );
END $$;

-- City 1: order without purchase pin (Customer 1 at 31.34, 30.52)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
INSERT INTO pg_temp.ctx (k, v)
VALUES (
  'o_no_pin',
  (api.create_order(
    gen_random_uuid(),
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'No purchase pin order',
    9000,
    'cash',
    'Local bakery',
    NULL,
    NULL,
    NULL,
    NULL
  ))->>'id'
);
SELECT pg_temp.reset_actor();

-- City 1: order with purchase pin (Customer 2 at 31.33, 30.51; purchase pin at 31.345, 30.525)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
INSERT INTO pg_temp.ctx (k, v)
VALUES (
  'o_with_pin',
  (api.create_order(
    gen_random_uuid(),
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000003',
    'With purchase pin order',
    8500,
    'cash',
    'Central pharmacy',
    31.345,
    30.525,
    NULL,
    NULL
  ))->>'id'
);
SELECT pg_temp.reset_actor();

-- City 2: order for cross-city isolation check
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000092');
INSERT INTO pg_temp.ctx (k, v)
VALUES (
  'o_city2',
  (api.create_order(
    gen_random_uuid(),
    '10000000-0000-4000-8000-000000000002',
    '40000000-0000-4000-8000-000000000091',
    'City2 order',
    7000,
    'cash',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL
  ))->>'id'
);
SELECT pg_temp.reset_actor();

-- Put Courier 1 on shift and assign o_no_pin (accepted) so Courier 1 has an open order; Courier 2 remains free & off shift
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, 'courier 1 starts shift');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE
  v_oid uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_no_pin');
BEGIN
  PERFORM api.order_command(v_oid, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_oid, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_oid, 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
END $$;
SELECT is((SELECT offer_expires_at FROM api.admin_order_queue WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_no_pin')), now() + interval '45 seconds', 'admin sees when the pending offer runs out');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
DO $$
DECLARE
  v_oid uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_no_pin');
BEGIN
  PERFORM api.order_command(v_oid, 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

-- === Admin 1 (City 1) assertions ===
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is((SELECT offer_expires_at FROM api.admin_order_queue WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_no_pin')), NULL::timestamptz, 'no offer end once the courier accepted');

SELECT is(
  (
    SELECT ARRAY[address_lat::text, address_lng::text, COALESCE(purchase_lat::text, 'NULL'), COALESCE(purchase_lng::text, 'NULL')]
    FROM api.admin_order_queue
    WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_no_pin')
  ),
  ARRAY['30.52', '31.34', 'NULL', 'NULL']::text[],
  'admin_order_queue returns address_lat/lng and NULL purchase_lat/lng when no purchase pin'
);

SELECT is(
  (
    SELECT ARRAY[address_lat::text, address_lng::text, purchase_lat::text, purchase_lng::text]
    FROM api.admin_order_queue
    WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_with_pin')
  ),
  ARRAY['30.51', '31.33', '30.525', '31.345']::text[],
  'admin_order_queue returns address_lat/lng and purchase_lat/lng when purchase pin given'
);

SELECT is(
  (SELECT count(*)::int FROM api.admin_order_queue WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_city2')),
  0,
  'admin1 does not see city2 orders in admin_order_queue'
);

SELECT is(
  (SELECT array_agg(courier_id ORDER BY courier_id) FROM api.admin_couriers),
  ARRAY['30000000-0000-4000-8000-000000000021'::uuid, '30000000-0000-4000-8000-000000000022'::uuid],
  'admin1 sees only active city1 couriers in admin_couriers (excludes inactive and city2)'
);

SELECT is(
  (
    SELECT (
      name = 'Dev Courier 1'
      AND phone = '+201000000021'
      AND partner_name = 'Dev Partner Alpha'
      AND on_shift = true
      AND shift_started_at IS NOT NULL
      AND current_order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_no_pin')
    )
    FROM api.admin_couriers
    WHERE courier_id = '30000000-0000-4000-8000-000000000021'
  ),
  true,
  'admin_couriers reports on_shift, shift_started_at, and current_order_id for busy courier'
);

SELECT is(
  (
    SELECT (
      name = 'Dev Courier 2'
      AND phone = '+201000000022'
      AND partner_name = 'Dev Partner Beta'
      AND on_shift = false
      AND shift_started_at IS NULL
      AND current_order_id IS NULL
    )
    FROM api.admin_couriers
    WHERE courier_id = '30000000-0000-4000-8000-000000000022'
  ),
  true,
  'admin_couriers reports off-shift free courier with NULL shift_started_at and NULL current_order_id'
);

SELECT pg_temp.reset_actor();

-- === Admin of City 2 sees ONLY City 2 ===
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000091');
SELECT is(
  (SELECT array_agg(id) FROM api.admin_order_queue),
  ARRAY[(SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_city2')],
  'city2 admin sees only city2 orders in admin_order_queue'
);
SELECT is(
  (SELECT array_agg(courier_id) FROM api.admin_couriers),
  ARRAY['30000000-0000-4000-8000-000000000093'::uuid],
  'city2 admin sees only city2 couriers in admin_couriers'
);
SELECT pg_temp.reset_actor();

-- === Non-admin roles get nothing from either view ===
-- Partner manager
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000031');
SELECT is(
  (SELECT count(*)::int FROM api.admin_order_queue) + (SELECT count(*)::int FROM api.admin_couriers),
  0,
  'partner_manager gets 0 rows from admin_order_queue and admin_couriers'
);
SELECT pg_temp.reset_actor();

-- Courier
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (SELECT count(*)::int FROM api.admin_order_queue) + (SELECT count(*)::int FROM api.admin_couriers),
  0,
  'courier gets 0 rows from admin_order_queue and admin_couriers'
);
SELECT pg_temp.reset_actor();

-- Customer
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT count(*)::int FROM api.admin_order_queue) + (SELECT count(*)::int FROM api.admin_couriers),
  0,
  'customer gets 0 rows from admin_order_queue and admin_couriers'
);
SELECT pg_temp.reset_actor();

-- Anonymous caller is denied permission on both views
SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT count(*) FROM api.admin_order_queue$$,
  '42501', NULL,
  'anon cannot read api.admin_order_queue'
);
SELECT throws_ok(
  $$SELECT count(*) FROM api.admin_couriers$$,
  '42501', NULL,
  'anon cannot read api.admin_couriers'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
