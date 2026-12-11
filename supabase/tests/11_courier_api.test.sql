BEGIN;
SELECT plan(18);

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
GRANT ALL ON TABLE pg_temp.ctx TO authenticated, service_role;

-- Customer 1 orders from a shop with a known point; admin offers it to courier 1.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is((SELECT count(*)::int FROM api.courier_open_shift), 0, 'courier_open_shift is empty before the shift');
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, 'courier 1 starts a shift');
SELECT is((SELECT count(*)::int FROM api.courier_open_shift), 1, 'courier_open_shift shows the open shift');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT is((SELECT count(*)::int FROM api.courier_open_shift), 0, 'courier_open_shift never shows another courier''s shift');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
INSERT INTO pg_temp.ctx (k, v)
SELECT 'o1', (api.create_order(
  gen_random_uuid(),
  '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  'Courier API order',
  9000,
  'cash',
  'Minya Market',
  31.345,
  30.525
))->>'id';
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 2, gen_random_uuid(), '{}'::jsonb);
SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
SELECT pg_temp.reset_actor();

-- 1. Offer view: shop point and rounded store -> customer distance, no customer point.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (SELECT (purchase_lat = 30.525 AND purchase_lng = 31.345) FROM api.courier_current_offer WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')),
  true,
  'courier_current_offer exposes the shop point as purchase_lat/lng'
);
SELECT is(
  (SELECT trip_distance_m FROM api.courier_current_offer WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')),
  (SELECT (round(extensions.ST_Distance(
     extensions.ST_SetSRID(extensions.ST_MakePoint(31.345, 30.525), 4326)::extensions.geography,
     extensions.ST_SetSRID(extensions.ST_MakePoint(31.34, 30.52), 4326)::extensions.geography) / 100.0) * 100)::int),
  'courier_current_offer gives the store -> customer distance rounded to 100 m'
);
SELECT is(
  (SELECT count(*)::int FROM information_schema.columns
   WHERE table_schema = 'api' AND table_name = 'courier_current_offer'
     AND column_name IN ('address_lat', 'address_lng', 'address_point')),
  0,
  'courier_current_offer never exposes the customer point'
);

-- 2. Upload before the courier is at the shop is refused.
SELECT throws_ok(
  $$SELECT api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'price')$$,
  'PT403', 'transition_not_allowed',
  'prepare_courier_upload refuses an order that is only offered'
);

SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
SELECT throws_ok(
  $$SELECT api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'price')$$,
  'PT403', 'transition_not_allowed',
  'prepare_courier_upload refuses an accepted order before arrival at the shop'
);

-- 3. Current order view: plain coordinates.
SELECT is(
  (SELECT (address_lat = 30.52 AND address_lng = 31.34 AND purchase_lat = 30.525 AND purchase_lng = 31.345)
   FROM api.courier_current_order WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')),
  true,
  'courier_current_order exposes address_lat/lng and purchase_lat/lng'
);

SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'arrive_at_source', 5, gen_random_uuid(), '{}'::jsonb);

-- 4. Upload slot at the shop.
SELECT is(
  api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'price'),
  jsonb_build_object('order_id', (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'kind', 'price'),
  'prepare_courier_upload returns the order id and kind at the shop'
);
SELECT throws_ok(
  $$SELECT api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'request')$$,
  'PT400', 'invalid_payload:kind',
  'prepare_courier_upload refuses an unknown kind'
);

-- 5. Per-order quota: 6 slots.
DO $$
BEGIN
  FOR i IN 1..5 LOOP
    PERFORM api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'receipt');
  END LOOP;
END $$;
SELECT throws_ok(
  $$SELECT api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'receipt')$$,
  'PT429', 'rate_limited',
  'prepare_courier_upload refuses the 7th slot for one order'
);
SELECT pg_temp.reset_actor();

-- 6. Other courier and customer are refused.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT throws_ok(
  $$SELECT api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'price')$$,
  'PT404', 'not_found',
  'another courier cannot prepare an upload for the order'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.prepare_courier_upload((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'price')$$,
  'PT403', 'transition_not_allowed',
  'a customer cannot prepare a courier upload'
);
SELECT pg_temp.reset_actor();

-- 7. Anonymous callers cannot run it; the definer helper is not callable directly by clients.
SELECT is(
  has_function_privilege('anon', 'api.prepare_courier_upload(uuid, text)', 'EXECUTE'),
  false,
  'anon cannot execute api.prepare_courier_upload'
);
SELECT is(
  has_function_privilege('anon', 'app.courier_offer_trip_m(uuid)', 'EXECUTE'),
  false,
  'anon cannot execute app.courier_offer_trip_m'
);

-- 8. trip distance is NULL for a different courier (definer function checks the caller).
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT is(
  app.courier_offer_trip_m((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')),
  NULL,
  'courier_offer_trip_m gives nothing to a courier without the offer'
);
SELECT pg_temp.reset_actor();

SELECT * FROM finish();
ROLLBACK;
