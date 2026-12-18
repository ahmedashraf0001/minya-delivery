BEGIN;
SELECT plan(37);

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

-- ============================================================
-- D1: uuid-ossp + deterministic uuidv5 order id (no p_order_id)
-- ============================================================
SELECT has_extension('extensions', 'uuid-ossp', 'D1: uuid-ossp installed in extensions schema');

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'api'
      AND p.proname = 'create_order'
      AND p.pronargs = 12
  ),
  0,
  'D1: api.create_order has no 12-arg overload with p_order_id'
);

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
DO $$
DECLARE
  v_key uuid := '77777777-0000-4000-8000-000000000001';
  v_expected_id uuid := extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000011'::uuid, v_key::text);
  v_res jsonb;
BEGIN
  v_res := api.create_order(
    v_key,
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'Deterministic order',
    10000,
    'cash',
    'Corner shop',
    NULL, NULL,
    ARRAY['orders/' || v_expected_id::text || '/req1.jpg']::text[]
  );
  INSERT INTO pg_temp.ctx VALUES ('d1_cust_match', ((v_res->>'id')::uuid = v_expected_id)::text);
  INSERT INTO pg_temp.ctx VALUES ('d1_order_id', v_res->>'id');
END $$;
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 'd1_cust_match'),
  'true',
  'D1: customer create_order uses uuidv5(auth.uid(), idempotency_key) and accepts pre-computed attachment path'
);

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE
  v_key uuid := '77777777-0000-4000-8000-000000000002';
  v_expected_id uuid := extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000001'::uuid, v_key::text);
  v_res jsonb;
BEGIN
  v_res := api.create_order(
    v_key,
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'Admin created order',
    9000,
    'cash',
    NULL, NULL, NULL, NULL,
    '30000000-0000-4000-8000-000000000011'
  );
  INSERT INTO pg_temp.ctx VALUES ('d1_admin_match', ((v_res->>'id')::uuid = v_expected_id)::text);
END $$;
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 'd1_admin_match'),
  'true',
  'D1: admin create_order uses admin own auth.uid() as uuidv5 namespace'
);

-- ============================================================
-- D2: handle_user_phone_sync & create_order non-empty profiles.phone
-- ============================================================
INSERT INTO auth.users (
  id, instance_id, aud, role, email, phone, phone_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES (
  '99990000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'phonesync@dev.local',
  '+201088880001', now(), '{}', '{"name":"Phone Sync User"}', now(), now()
);

UPDATE auth.users
SET phone = '+201088880002', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000002';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000002'),
  '+201088880002',
  'D2: confirmed non-empty phone copies to profiles.phone'
);

UPDATE auth.users
SET phone = '+201088880003', phone_confirmed_at = NULL
WHERE id = '99990000-0000-4000-8000-000000000002';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000002'),
  '+201088880002',
  'D2: unconfirmed pending phone change leaves old confirmed profiles.phone'
);

-- Restore confirmed phone, then remove confirmation only
UPDATE auth.users
SET phone = '+201088880002', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000002';

UPDATE auth.users
SET phone_confirmed_at = NULL
WHERE id = '99990000-0000-4000-8000-000000000002';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000002'),
  NULL,
  'D2: removing phone_confirmed_at clears profiles.phone to NULL'
);

-- Restore confirmed phone, then set phone = NULL
UPDATE auth.users
SET phone = '+201088880004', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000002';

UPDATE auth.users
SET phone = NULL
WHERE id = '99990000-0000-4000-8000-000000000002';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000002'),
  NULL,
  'D2: removing auth.users.phone clears profiles.phone to NULL'
);

-- Restore confirmed phone, then set phone = empty whitespace
UPDATE auth.users
SET phone = '+201088880005', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000002';

UPDATE auth.users
SET phone = '   ', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000002';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000002'),
  NULL,
  'D2: empty/whitespace auth.users.phone clears profiles.phone to NULL'
);

-- Customer with confirmed auth.users.phone_confirmed_at but NULL profiles.phone cannot create_order
UPDATE app.profiles SET phone = NULL WHERE id = '30000000-0000-4000-8000-000000000012';
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000003', 'No phone in profile', 5000, 'cash')$$,
  'PT422', 'guard_failed:phone_not_verified',
  'D2: api.create_order requires non-empty profiles.phone as well as phone_confirmed_at'
);
SELECT pg_temp.reset_actor();
UPDATE app.profiles SET phone = '+201000000012' WHERE id = '30000000-0000-4000-8000-000000000012';

-- ============================================================
-- D3: Length limits (300 chars) and max 10 attachment paths
-- ============================================================
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Valid req', 5000, 'cash', repeat('p', 301))$$,
  'PT400', 'invalid_payload:purchase_place_text',
  'D3: create_order rejects purchase_place_text > 300 chars'
);

SELECT throws_ok(
  $$
  SELECT api.create_order(
    '77777777-0000-4000-8000-000000000009',
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'Too many attachments',
    5000,
    'cash',
    NULL, NULL, NULL,
    (
      SELECT array_agg(
        'orders/' || extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000011'::uuid, '77777777-0000-4000-8000-000000000009')::text || '/f' || g || '.jpg'
      )
      FROM generate_series(1, 11) g
    )
  )
  $$,
  'PT400', 'invalid_payload:request_attachment_paths',
  'D3: create_order rejects more than 10 attachment paths'
);

SELECT throws_ok(
  $$SELECT api.create_address('10000000-0000-4000-8000-000000000001', 31.34, 30.52, repeat('s', 301))$$,
  'PT400', 'invalid_payload:street',
  'D3: create_address rejects street > 300 chars'
);

SELECT throws_ok(
  $$SELECT api.create_address('10000000-0000-4000-8000-000000000001', 31.34, 30.52, 'Valid street', repeat('l', 301))$$,
  'PT400', 'invalid_payload:landmark',
  'D3: create_address rejects landmark > 300 chars'
);
SELECT pg_temp.reset_actor();

-- ============================================================
-- D4: order_command raises guard_failed:order_limit_missing
-- ============================================================
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id'), 'start_review', 1, gen_random_uuid(), '{}'::jsonb))->>'state',
  'in_review',
  'D4 setup: order moved to in_review'
);
SELECT pg_temp.reset_actor();

-- Strip effective_max_order_piastres from settings_snapshot
UPDATE app.orders
SET settings_snapshot = settings_snapshot - 'effective_max_order_piastres'
WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id');

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id'), 'approve', 2, gen_random_uuid(), '{"budget_piastres":999999}'::jsonb)$$,
  'PT422', 'guard_failed:order_limit_missing',
  'D4: order_command raises guard_failed:order_limit_missing when effective_max_order_piastres is missing'
);
SELECT pg_temp.reset_actor();

-- Restore effective_max_order_piastres for subsequent tests
UPDATE app.orders
SET settings_snapshot = settings_snapshot || '{"effective_max_order_piastres":20000}'::jsonb
WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id');

-- ============================================================
-- D5: Service-role api wrappers (permission denied for authenticated & anon)
-- ============================================================
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok($$SELECT * FROM api.claim_outbox(5)$$, '42501', NULL, 'D5: authenticated denied on api.claim_outbox');
SELECT throws_ok($$SELECT api.mark_outbox_delivered(ARRAY[]::uuid[])$$, '42501', NULL, 'D5: authenticated denied on api.mark_outbox_delivered');
SELECT throws_ok($$SELECT api.fail_outbox(gen_random_uuid(), 'boom')$$, '42501', NULL, 'D5: authenticated denied on api.fail_outbox');
SELECT throws_ok($$SELECT api.expire_offers()$$, '42501', NULL, 'D5: authenticated denied on api.expire_offers');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as_anon();
SELECT throws_ok($$SELECT * FROM api.claim_outbox(5)$$, '42501', NULL, 'D5: anon denied on api.claim_outbox');
SELECT throws_ok($$SELECT api.mark_outbox_delivered(ARRAY[]::uuid[])$$, '42501', NULL, 'D5: anon denied on api.mark_outbox_delivered');
SELECT throws_ok($$SELECT api.fail_outbox(gen_random_uuid(), 'boom')$$, '42501', NULL, 'D5: anon denied on api.fail_outbox');
SELECT throws_ok($$SELECT api.expire_offers()$$, '42501', NULL, 'D5: anon denied on api.expire_offers');
SELECT pg_temp.reset_actor();

-- service_role can call all 4 wrappers; fail_outbox stores short last_error without touching available_at
DO $$
DECLARE
  v_row app.outbox%ROWTYPE;
  v_avail_before timestamptz;
  v_avail_after timestamptz;
  v_last_err text;
  v_del_cnt int;
  v_exp_cnt int;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';

  SELECT * INTO v_row FROM api.claim_outbox(1) LIMIT 1;
  v_avail_before := v_row.available_at;

  PERFORM api.fail_outbox(v_row.id, repeat('e', 600));

  SELECT available_at, last_error INTO v_avail_after, v_last_err
  FROM app.outbox WHERE id = v_row.id;

  v_del_cnt := api.mark_outbox_delivered(ARRAY[v_row.id]);
  v_exp_cnt := api.expire_offers();

  INSERT INTO pg_temp.ctx VALUES (
    'd5_ok',
    (
      v_row.id IS NOT NULL
      AND v_avail_after = v_avail_before
      AND length(v_last_err) <= 500
      AND length(v_last_err) > 0
      AND v_del_cnt = 1
      AND v_exp_cnt >= 0
    )::text
  );
  EXECUTE 'RESET ROLE';
END $$;

SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 'd5_ok'),
  'true',
  'D5: service_role executes api.claim_outbox, api.fail_outbox (short last_error, retry time unchanged), api.mark_outbox_delivered, api.expire_offers'
);

-- ============================================================
-- D6: api.realtime_access() for customer, courier, admin, partner_manager
-- ============================================================
-- Customer without p_order_id -> not_found
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT * FROM api.realtime_access()$$,
  'PT404', 'not_found',
  'D6: customer without p_order_id gets not_found'
);

-- Customer when order is in_review (before accepted) -> not_found
SELECT throws_ok(
  $$SELECT * FROM api.realtime_access((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id'))$$,
  'PT404', 'not_found',
  'D6: customer before accepted state gets not_found'
);
SELECT pg_temp.reset_actor();

-- Inactive courier -> not_found
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000023');
SELECT throws_ok(
  $$SELECT * FROM api.realtime_access()$$,
  'PT404', 'not_found',
  'D6: inactive courier gets not_found'
);
SELECT pg_temp.reset_actor();

-- Active courier off shift -> not_found
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT * FROM api.realtime_access()$$,
  'PT404', 'not_found',
  'D6: active courier off shift gets not_found'
);

-- Start shift -> active courier on shift gets (courier, city_id, courier_id, NULL)
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, 'D6 setup: courier 1 starts shift');
SELECT is(
  (SELECT role || ':' || city_id::text || ':' || courier_id::text || ':' || COALESCE(order_id::text, 'NULL') FROM api.realtime_access()),
  'courier:10000000-0000-4000-8000-000000000001:30000000-0000-4000-8000-000000000021:NULL',
  'D6: active courier on shift gets courier realtime access'
);
SELECT pg_temp.reset_actor();

-- Move order to accepted (v2 -> v3 approved -> v4 offered -> v5 accepted)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id');
BEGIN
  PERFORM api.order_command(v_id, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id');
BEGIN
  PERFORM api.order_command(v_id, 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

-- Customer owning accepted order -> gets (customer, city_id, courier_id, order_id)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (
    SELECT role || ':' || city_id::text || ':' || courier_id::text || ':' || order_id::text
    FROM api.realtime_access((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id'))
  ),
  'customer:10000000-0000-4000-8000-000000000001:30000000-0000-4000-8000-000000000021:' || (SELECT v FROM pg_temp.ctx WHERE k = 'd1_order_id'),
  'D6: customer owning accepted order gets realtime access with courier_id'
);
SELECT pg_temp.reset_actor();

-- Another customer (not owner) -> not_found
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT throws_ok(
  $$SELECT * FROM api.realtime_access((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id'))$$,
  'PT404', 'not_found',
  'D6: non-owning customer gets not_found'
);
SELECT pg_temp.reset_actor();

-- Admin -> gets (admin, city_id, NULL, NULL)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (SELECT role || ':' || city_id::text || ':' || COALESCE(courier_id::text, 'NULL') || ':' || COALESCE(order_id::text, 'NULL') FROM api.realtime_access()),
  'admin:10000000-0000-4000-8000-000000000001:NULL:NULL',
  'D6: admin gets realtime access for their city'
);
SELECT pg_temp.reset_actor();

-- Partner manager -> not_found
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000031');
SELECT throws_ok(
  $$SELECT * FROM api.realtime_access()$$,
  'PT404', 'not_found',
  'D6: partner_manager gets not_found'
);
SELECT pg_temp.reset_actor();

-- Customer after order becomes terminal (cancelled) -> not_found
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id');
BEGIN
  PERFORM api.order_command(v_id, 'cancel', 5, gen_random_uuid(), '{}'::jsonb);
END $$;
SELECT throws_ok(
  $$SELECT * FROM api.realtime_access((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'd1_order_id'))$$,
  'PT404', 'not_found',
  'D6: customer after order leaves accepted..arrived gets not_found'
);
SELECT pg_temp.reset_actor();

-- ============================================================
-- D7: Literal list of active states for app.is_active_order_state
-- ============================================================
SELECT is(
  (
    SELECT array_agg(s ORDER BY s)
    FROM unnest(ARRAY[
      'submitted', 'in_review', 'approved', 'offered', 'accepted',
      'at_source', 'price_pending', 'purchased', 'on_the_way', 'arrived',
      'delivered', 'cancelled', 'unavailable', 'refused', 'failed'
    ]::text[]) AS s
    WHERE app.is_active_order_state(s)
  ),
  ARRAY['accepted', 'arrived', 'at_source', 'offered', 'on_the_way', 'price_pending', 'purchased']::text[],
  'D7: app.is_active_order_state matches exact literal active state list (changing requires rebuilding ux_orders_one_active_per_courier)'
);

SELECT * FROM finish();
ROLLBACK;
