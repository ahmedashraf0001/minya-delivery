BEGIN;
SELECT plan(13);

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

-- A Google user: no phone yet.
INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES ('30000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'google-user@example.com', '{"name":"Google User"}', now(), now());

SELECT is((SELECT role FROM app.profiles WHERE id = '30000000-0000-4000-8000-0000000000a1'), 'customer', 'a Google user becomes a customer');

SELECT pg_temp.act_as('30000000-0000-4000-8000-0000000000a1');
SELECT throws_ok($$SELECT api.start_phone_check('12345')$$, 'PT400', 'validation_failed:phone', 'only Egyptian mobiles');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'x', 5000, 'cash')$$,
  'PT422', NULL, 'no order before the phone is confirmed'
);
INSERT INTO pg_temp.ctx SELECT 'code', (api.start_phone_check('0109 999 8888'))->>'code';
RESET ROLE;

SELECT is((api.confirm_phone_check('201099998887', 'code ' || (SELECT v FROM pg_temp.ctx WHERE k = 'code')))->>'matched', 'false',
  'a message from another number does not confirm');
SELECT is((api.confirm_phone_check('201099998888', 'كود التأكيد 000000'))->>'matched', 'false', 'a wrong code does not confirm');
SELECT is((api.confirm_phone_check('201099998888', 'كود التأكيد ' || (SELECT v FROM pg_temp.ctx WHERE k = 'code')))->>'matched', 'true',
  'the right code from the same number confirms');
SELECT is((SELECT phone FROM app.profiles WHERE id = '30000000-0000-4000-8000-0000000000a1'), '+201099998888', 'the profile has the phone');

-- The same number on a courier account: both keep it.
INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES ('30000000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'google-courier@example.com', '{"name":"Courier"}', now(), now());
UPDATE app.profiles SET role = 'courier' WHERE id = '30000000-0000-4000-8000-0000000000a2';
SELECT pg_temp.act_as('30000000-0000-4000-8000-0000000000a2');
INSERT INTO pg_temp.ctx SELECT 'code2', (api.start_phone_check('01099998888'))->>'code';
RESET ROLE;
SELECT is((api.confirm_phone_check('201099998888', (SELECT v FROM pg_temp.ctx WHERE k = 'code2')))->>'matched', 'true',
  'a courier may confirm the number a customer account holds');
SELECT is(
  (SELECT count(*)::int FROM app.profiles WHERE phone = '+201099998888' AND phone_verified_at IS NOT NULL), 2,
  'the customer and the courier account both keep the number');

-- A second customer account takes the number from the first customer, not from the courier.
INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
VALUES ('30000000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'google-user2@example.com', '{"name":"Second"}', now(), now());
SELECT pg_temp.act_as('30000000-0000-4000-8000-0000000000a3');
INSERT INTO pg_temp.ctx SELECT 'code3', (api.start_phone_check('01099998888'))->>'code';
RESET ROLE;
SELECT is((api.confirm_phone_check('201099998888', (SELECT v FROM pg_temp.ctx WHERE k = 'code3')))->>'matched', 'true',
  'a second customer account confirms the number');
SELECT is(
  (SELECT string_agg(id::text, ',' ORDER BY id) FROM app.profiles WHERE phone = '+201099998888'),
  '30000000-0000-4000-8000-0000000000a2,30000000-0000-4000-8000-0000000000a3',
  'the first customer lost it, the courier kept it');

SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT api.confirm_phone_check('201099998888', '123456')$$, '42501', NULL, 'the app cannot confirm by itself');
RESET ROLE;

-- Five new codes an hour at most.
SELECT pg_temp.act_as('30000000-0000-4000-8000-0000000000a1');
SELECT throws_ok(
  $$SELECT api.start_phone_check('01099998888'), api.start_phone_check('01099998888'), api.start_phone_check('01099998888'),
           api.start_phone_check('01099998888'), api.start_phone_check('01099998888'), api.start_phone_check('01099998888')$$,
  'PT429', 'rate_limited', 'no endless new codes'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
