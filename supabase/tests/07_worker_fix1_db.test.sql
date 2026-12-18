BEGIN;
SELECT plan(46);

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
-- H3: seed.sql auth.users token columns are '' instead of NULL
-- ============================================================
SELECT is(
  (
    SELECT count(*)::int
    FROM auth.users
    WHERE id IN (
      '30000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000002',
      '30000000-0000-4000-8000-000000000011',
      '30000000-0000-4000-8000-000000000012',
      '30000000-0000-4000-8000-000000000013',
      '30000000-0000-4000-8000-000000000021',
      '30000000-0000-4000-8000-000000000022',
      '30000000-0000-4000-8000-000000000023',
      '30000000-0000-4000-8000-000000000031',
      '30000000-0000-4000-8000-000000000032'
    )
    AND (
      confirmation_token IS NULL
      OR recovery_token IS NULL
      OR email_change IS NULL
      OR email_change_token_new IS NULL
      OR email_change_token_current IS NULL
      OR phone_change IS NULL
      OR phone_change_token IS NULL
      OR reauthentication_token IS NULL
    )
  ),
  0,
  'H3: seeded auth.users have empty strings instead of NULL in token columns'
);

-- ============================================================
-- F2 (DB): app.profiles.phone always holds canonical +20... spelling
-- ============================================================
INSERT INTO auth.users (
  id, instance_id, aud, role, email, phone, phone_confirmed_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES (
  '99990000-0000-4000-8000-000000000071',
  '00000000-0000-4000-8000-000000000000',
  'authenticated', 'authenticated', 'gotruephone@dev.local',
  '201077770001', now(), '', '', '', '',
  '{}', '{"name":"GoTrue Phone"}', now(), now()
);

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000071'),
  '+201077770001',
  'F2: handle_new_user canonicalizes GoTrue digits-only phone to +20...'
);

UPDATE auth.users
SET phone = '201077770002', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000071';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000071'),
  '+201077770002',
  'F2: handle_user_phone_sync canonicalizes GoTrue digits-only phone to +20...'
);

UPDATE auth.users
SET phone = '+201077770003', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000071';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000071'),
  '+201077770003',
  'F2: handle_user_phone_sync preserves +20... phone'
);

UPDATE app.profiles
SET phone = '201077770004'
WHERE id = '99990000-0000-4000-8000-000000000071';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000071'),
  '+201077770004',
  'F2: app.profiles trigger canonicalizes direct phone write to +20...'
);

-- K2: strange phone in auth.users never aborts sign-up trigger; CHECK uses ^\+[1-9][0-9]{6,14}$
INSERT INTO auth.users (
  id, instance_id, aud, role, email, phone, phone_confirmed_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES (
  '99990000-0000-4000-8000-000000000072',
  '00000000-0000-4000-8000-000000000000',
  'authenticated', 'authenticated', 'strangephone@dev.local',
  'not-a-phone-!!!', NULL, '', '', '', '',
  '{}', '{"name":"Strange Phone"}', now(), now()
);

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000072'),
  NULL::text,
  'K2: strange phone in auth.users does not abort sign-up trigger and stores NULL'
);

SELECT ok(
  (
    SELECT position('^\+[1-9][0-9]{6,14}$' in pg_get_constraintdef(c.oid)) > 0
    FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = r.relnamespace
    WHERE n.nspname = 'app' AND r.relname = 'profiles' AND c.conname = 'profiles_phone_canonical'
  ),
  'K2: profiles_phone_canonical CHECK uses ^\+[1-9][0-9]{6,14}$'
);

-- ============================================================
-- F1: previous_courier_id in outbox payload on reassign, expire_offers, cancel, decline_offer
-- ============================================================
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, 'F1 setup: courier 1 starts shift');
SELECT pg_temp.reset_actor();

-- Helper: create order 1 for reassign + expire_offers + decline_offer
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
INSERT INTO pg_temp.ctx
SELECT 'f1_o1', (api.create_order(
  gen_random_uuid(),
  '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  'F1 order 1',
  10000,
  'cash'
))->>'id';
SELECT pg_temp.reset_actor();

-- Move f1_o1 to offered -> expire_offer
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1');
BEGIN
  PERFORM api.order_command(v_id, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

UPDATE app.dispatch_offers
SET expires_at = now() - interval '1 second'
WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1') AND status = 'pending';

SELECT is(app.expire_offers(now()), 1, 'F1: expire_offers expires 1 pending offer');

SELECT is(
  (
    SELECT (payload->>'previous_courier_id') || '|' || COALESCE(payload->>'courier_id', 'NULL')
    FROM app.outbox
    WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1')
      AND payload->>'action' = 'expire_offer'
    ORDER BY created_at DESC LIMIT 1
  ),
  '30000000-0000-4000-8000-000000000021|NULL',
  'F1: expire_offers puts previous_courier_id in outbox payload while courier_id is NULL'
);

-- Offer again (v5 -> v6 offered), courier accepts (v6 -> v7 accepted), admin reassigns (v7 -> v8 approved)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1'), 'offer', 5, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb))->>'state',
  'offered',
  'F1: re-offer f1_o1'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1'), 'accept_offer', 6, gen_random_uuid(), '{}'::jsonb))->>'state',
  'accepted',
  'F1: courier accepts f1_o1'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1'), 'reassign', 7, gen_random_uuid(), '{"reason":"courier bike flat"}'::jsonb))->>'state',
  'approved',
  'F1: admin reassigns f1_o1'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (
    SELECT (payload->>'previous_courier_id') || '|' || COALESCE(payload->>'courier_id', 'NULL')
    FROM app.outbox
    WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1')
      AND payload->>'action' = 'reassign'
    ORDER BY created_at DESC LIMIT 1
  ),
  '30000000-0000-4000-8000-000000000021|NULL',
  'F1: reassign puts previous_courier_id in outbox payload while courier_id is NULL'
);

-- Offer again (v8 -> v9 offered), then customer cancels (v9 -> v10 cancelled)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1'), 'offer', 8, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb))->>'state',
  'offered',
  'F1: offer f1_o1 before cancel'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1'), 'cancel', 9, gen_random_uuid(), '{}'::jsonb))->>'state',
  'cancelled',
  'F1: customer cancels offered f1_o1'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (
    SELECT (payload->>'previous_courier_id') || '|' || COALESCE(payload->>'courier_id', 'NULL')
    FROM app.outbox
    WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'f1_o1')
      AND payload->>'action' = 'cancel'
    ORDER BY created_at DESC LIMIT 1
  ),
  '30000000-0000-4000-8000-000000000021|NULL',
  'F1: cancel while offered puts previous_courier_id in outbox payload while courier_id is NULL'
);

-- ============================================================
-- H1: app.device_tokens and API functions
-- ============================================================
SELECT has_table('app', 'device_tokens', 'H1: app.device_tokens table exists');

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.register_device_token('ios', 'tok-bad-platform')$$,
  'PT400', 'invalid_payload:platform',
  'H1: register_device_token rejects unsupported platform'
);

DO $$
BEGIN
  PERFORM api.register_device_token('android', 'tok-c1-1');
  PERFORM api.register_device_token('android', 'tok-c1-2');
  PERFORM api.register_device_token('web',     'tok-c1-3');
  PERFORM api.register_device_token('android', 'tok-c1-4');
  PERFORM api.register_device_token('web',     'tok-c1-5');
  PERFORM api.register_device_token('android', 'tok-c1-6');
END $$;
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT count(*)::int FROM app.device_tokens WHERE user_id = '30000000-0000-4000-8000-000000000011' AND disabled_at IS NULL),
  5,
  'H1: register_device_token keeps at most 5 active tokens per user'
);

SELECT is(
  (SELECT count(*)::int FROM app.device_tokens WHERE user_id = '30000000-0000-4000-8000-000000000011'),
  5,
  'K7: register_device_token deletes surplus rows over 5 instead of disabling them'
);

-- Move token to another user who registers it
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT ok(
  (api.register_device_token('web', 'tok-c1-6'))->>'platform' = 'web',
  'H1: customer 2 registers existing token tok-c1-6'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT user_id::text || '|' || platform || '|' || (disabled_at IS NULL)::text FROM app.device_tokens WHERE token = 'tok-c1-6'),
  '30000000-0000-4000-8000-000000000012|web|true',
  'H1: token moves to last user who registered it'
);

-- Unregister is caller-only
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  api.unregister_device_token('tok-c1-6'),
  false,
  'H1: customer 1 cannot unregister token owned by customer 2'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT disabled_at IS NULL FROM app.device_tokens WHERE token = 'tok-c1-6'),
  true,
  'H1: token remains active after non-owner unregister attempt'
);

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT is(
  api.unregister_device_token('tok-c1-6'),
  true,
  'H1: owner can unregister their own device token'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT disabled_at IS NOT NULL FROM app.device_tokens WHERE token = 'tok-c1-6'),
  true,
  'H1: unregistered token has disabled_at set'
);

-- Service-role only checks
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok($$SELECT * FROM api.device_tokens_for(ARRAY['30000000-0000-4000-8000-000000000011'::uuid])$$, '42501', NULL, 'H1: authenticated denied on api.device_tokens_for');
SELECT throws_ok($$SELECT api.disable_device_tokens(ARRAY['tok-c1-2'])$$, '42501', NULL, 'H1: authenticated denied on api.disable_device_tokens');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as_anon();
SELECT throws_ok($$SELECT * FROM api.device_tokens_for(ARRAY['30000000-0000-4000-8000-000000000011'::uuid])$$, '42501', NULL, 'H1: anon denied on api.device_tokens_for');
SELECT throws_ok($$SELECT api.disable_device_tokens(ARRAY['tok-c1-2'])$$, '42501', NULL, 'H1: anon denied on api.disable_device_tokens');
SELECT pg_temp.reset_actor();

DO $$
DECLARE
  v_before int;
  v_disabled int;
  v_after int;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';
  SELECT count(*)::int INTO v_before
  FROM api.device_tokens_for(ARRAY['30000000-0000-4000-8000-000000000011'::uuid]);

  v_disabled := api.disable_device_tokens(ARRAY['tok-c1-2', 'tok-c1-3']);

  SELECT count(*)::int INTO v_after
  FROM api.device_tokens_for(ARRAY['30000000-0000-4000-8000-000000000011'::uuid]);

  INSERT INTO pg_temp.ctx VALUES ('h1_sr', v_before::text || '|' || v_disabled::text || '|' || v_after::text);
  EXECUTE 'RESET ROLE';
END $$;

SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 'h1_sr'),
  '4|2|2',
  'H1: service_role lists active tokens and disables unregistered tokens'
);

-- K7: prune_disabled_device_tokens deletes disabled rows older than 30 days, keeps newer disabled & active rows
UPDATE app.device_tokens
SET disabled_at = now() - interval '31 days'
WHERE token = 'tok-c1-2';

UPDATE app.device_tokens
SET disabled_at = now() - interval '29 days'
WHERE token = 'tok-c1-3';

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok($$SELECT api.prune_disabled_device_tokens()$$, '42501', NULL, 'K7: authenticated denied on api.prune_disabled_device_tokens');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as_anon();
SELECT throws_ok($$SELECT api.prune_disabled_device_tokens()$$, '42501', NULL, 'K7: anon denied on api.prune_disabled_device_tokens');
SELECT pg_temp.reset_actor();

DO $$
DECLARE
  v_pruned int;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';
  v_pruned := api.prune_disabled_device_tokens();
  INSERT INTO pg_temp.ctx VALUES ('k7_pruned', v_pruned::text);
  EXECUTE 'RESET ROLE';
END $$;

SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 'k7_pruned') || '|' ||
  (SELECT count(*)::int FROM app.device_tokens WHERE token = 'tok-c1-2')::text || '|' ||
  (SELECT count(*)::int FROM app.device_tokens WHERE token = 'tok-c1-3')::text || '|' ||
  (SELECT count(*)::int FROM app.device_tokens WHERE token = 'tok-c1-4')::text,
  '1|0|1|1',
  'K7: prune_disabled_device_tokens deletes disabled rows older than 30 days and keeps newer disabled and active rows'
);

-- ============================================================
-- H2: api.order_detail(p_order_id) visibility across roles & states
-- ============================================================
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
INSERT INTO pg_temp.ctx
SELECT 'h2_o', (api.create_order(
  gen_random_uuid(),
  '10000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  'H2 detail order',
  10000,
  'cash'
))->>'id';
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o');
BEGIN
  PERFORM api.order_command(v_id, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

-- Offered state: courier sees street & zone, NO customer phone/landmark/point
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (
    SELECT (zone_name = 'Dev Central Zone' AND address_street = 'Dev Main St 10' AND offer_id IS NOT NULL AND customer_phone IS NULL AND customer_name IS NULL AND address_landmark IS NULL AND address_point IS NULL)
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))
  ),
  true,
  'H2: courier sees offered order with zone/street only, no customer phone/landmark/point'
);

-- K6: for courier with an offered order, api.order_detail returns exact fields of api.courier_current_offer, others NULL
SELECT is(
  (
    SELECT (
      d.id = c.id
      AND d.city_id = c.city_id
      AND d.state = c.state
      AND d.version = c.version
      AND d.offer_id = c.offer_id
      AND d.offer_expires_at = c.offer_expires_at
      AND d.zone_id = c.zone_id
      AND d.zone_name = c.zone_name
      AND d.address_street = c.address_street
      AND d.request_text = c.request_text
      AND d.purchase_place_text IS NOT DISTINCT FROM c.purchase_place_text
      AND d.budget_piastres = c.budget_piastres
      AND d.delivery_fee_piastres = c.delivery_fee_piastres
      AND d.payment_method = c.payment_method
      AND d.allowed_actions = c.allowed_actions
      AND d.created_at = c.created_at
      AND d.updated_at = c.updated_at
      AND d.customer_id IS NULL
      AND d.customer_name IS NULL
      AND d.customer_phone IS NULL
      AND d.courier_id IS NULL
      AND d.courier_name IS NULL
      AND d.courier_phone IS NULL
      AND d.address_id IS NULL
      AND d.address_landmark IS NULL
      AND d.address_point IS NULL
      AND d.purchase_point IS NULL
      AND d.quoted_price_piastres IS NULL
      AND d.approved_price_piastres IS NULL
      AND d.payment_state IS NULL
      AND d.needs_clarification IS NULL
      AND d.question IS NULL
      AND d.answer IS NULL
      AND d.amount_due_piastres IS NULL
      AND d.collected_piastres IS NULL
    )
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o')) d
    JOIN api.courier_current_offer c ON c.id = d.id
  ),
  true,
  'K6: courier offered order_detail returns exact courier_current_offer fields and NULL for all other columns'
);
SELECT pg_temp.reset_actor();

-- Offered state: customer sees NULL courier_name/phone/id
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (
    SELECT (state = 'offered' AND courier_id IS NULL AND courier_name IS NULL AND courier_phone IS NULL)
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))
  ),
  true,
  'H2: customer sees offered order with NULL courier identity/phone'
);
SELECT pg_temp.reset_actor();

-- Customer 2 and partner manager get 0 rows
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT is(
  (SELECT count(*)::int FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))),
  0,
  'H2: other customer gets 0 rows from api.order_detail'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000031');
SELECT is(
  (SELECT count(*)::int FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))),
  0,
  'H2: partner manager gets 0 rows from api.order_detail'
);
SELECT pg_temp.reset_actor();

-- Advance to accepted -> verify courier sees customer phone+address and customer sees courier phone
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o');
BEGIN
  PERFORM api.order_command(v_id, 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
END $$;
SELECT is(
  (
    SELECT (customer_phone = '+201000000011' AND address_street = 'Dev Main St 10' AND address_landmark = 'Near Dev Square' AND address_point IS NOT NULL)
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))
  ),
  true,
  'H2: courier sees full customer phone and address on accepted order'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (
    SELECT (courier_name = 'Dev Courier 1' AND courier_phone = '+201000000021')
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))
  ),
  true,
  'H2: customer sees courier name and phone on accepted order'
);
SELECT pg_temp.reset_actor();

-- Finish order -> delivered
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o');
BEGIN
  PERFORM api.order_command(v_id, 'arrive_at_source', 5, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'enter_price', 6, gen_random_uuid(), '{"quoted_price_piastres":9000}'::jsonb);
  PERFORM api.order_command(v_id, 'approve_price', 7, gen_random_uuid(), '{"by":"phone"}'::jsonb);
  PERFORM api.order_command(v_id, 'mark_purchased', 8, gen_random_uuid(), jsonb_build_object('receipt_attachment_path', 'orders/' || v_id::text || '/r.jpg'));
  PERFORM api.order_command(v_id, 'start_delivery', 9, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'arrive_at_customer', 10, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'mark_delivered', 11, gen_random_uuid(), '{"collected_piastres":10500}'::jsonb);
END $$;

-- Finished order: courier sees own delivered order WITHOUT customer phone or address
SELECT is(
  (
    SELECT (
      state = 'delivered'
      AND collected_piastres = 10500
      AND zone_name = 'Dev Central Zone'
      AND customer_id IS NULL
      AND customer_name IS NULL
      AND customer_phone IS NULL
      AND address_id IS NULL
      AND address_street IS NULL
      AND address_landmark IS NULL
      AND address_point IS NULL
    )
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))
  ),
  true,
  'H2: courier sees finished own order without customer phone and address'
);
SELECT pg_temp.reset_actor();

-- Finished order: other courier gets 0 rows
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT is(
  (SELECT count(*)::int FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))),
  0,
  'H2: other courier gets 0 rows for finished order'
);
SELECT pg_temp.reset_actor();

-- Finished order: customer sees finished order without courier phone/name
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (
    SELECT (state = 'delivered' AND collected_piastres = 10500 AND courier_name IS NULL AND courier_phone IS NULL AND address_street = 'Dev Main St 10')
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))
  ),
  true,
  'H2: customer sees finished order without courier name/phone'
);
SELECT pg_temp.reset_actor();

-- Finished order: admin sees finished order with full customer and courier details
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (
    SELECT (state = 'delivered' AND customer_phone = '+201000000011' AND courier_phone = '+201000000021' AND address_street = 'Dev Main St 10')
    FROM api.order_detail((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'h2_o'))
  ),
  true,
  'H2: admin sees finished order with full details'
);
SELECT pg_temp.reset_actor();

SELECT * FROM finish();
ROLLBACK;
