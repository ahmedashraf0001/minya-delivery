BEGIN;
SELECT plan(22);

-- Schema & extension checks
SELECT has_schema('app', 'schema app exists');
SELECT has_schema('api', 'schema api exists');
SELECT has_extension('extensions', 'postgis', 'postgis installed in extensions schema');
SELECT has_table('app', 'orders', 'app.orders exists');
SELECT has_table('app', 'order_transitions', 'app.order_transitions exists');

-- Exact row count of app.order_transitions matching docs/ORDER_STATES.md (43 office rows + 6 automatic dispatch and price answer + 15 courier flow = 64)
SELECT is(
  (SELECT count(*)::int FROM app.order_transitions),
  64,
  'app.order_transitions has all 64 expanded rows from docs/ORDER_STATES.md'
);

-- RLS enabled and forced on EVERY table in app
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relkind = 'r'
      AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
  ),
  0,
  'every table in app has RLS enabled and forced'
);

-- Acceptance: No SECURITY DEFINER function without set search_path
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('app', 'api')
      AND p.prosecdef = true
      AND (
        p.proconfig IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'
        )
      )
  ),
  0,
  'no SECURITY DEFINER function in app or api without set search_path'
);

-- Acceptance: No function in api executable by anon
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'api'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ),
  0,
  'no function in api is executable by anon'
);

-- No function in app executable by anon
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'app'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ),
  0,
  'no function in app is executable by anon'
);

-- All views in api use security_invoker = true
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'api'
      AND c.relkind = 'v'
      AND (
        c.reloptions IS NULL
        OR NOT ('security_invoker=true' = ANY(c.reloptions))
      )
  ),
  0,
  'every view in api has security_invoker = true'
);

-- No api function mutates profiles.role (verify trigger assigns customer even when metadata says admin)
INSERT INTO auth.users (
  id, instance_id, aud, role, email, phone, phone_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES (
  '99990000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'spoof@dev.local',
  '+201099999999',
  now(),
  '{"role":"admin"}',
  '{"role":"admin","name":"Spoofed User"}',
  now(),
  now()
);

SELECT is(
  (SELECT role FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000001'),
  'customer',
  'new auth.users row always gets profile role customer, ignoring user_metadata/app_metadata'
);

SELECT is(
  (SELECT name FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000001'),
  'Spoofed User',
  'new auth.users trigger copies name from metadata'
);

-- anon has no schema usage on api or app
SELECT is(
  has_schema_privilege('anon', 'api', 'USAGE') OR has_schema_privilege('anon', 'app', 'USAGE'),
  false,
  'anon has no USAGE privilege on api or app schemas'
);

-- Every foreign key on every table in app has a supporting index
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'app'
      AND con.contype = 'f'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_index idx
        WHERE idx.indrelid = con.conrelid
          AND idx.indisvalid
          AND idx.indpred IS NULL
          AND (string_to_array(idx.indkey::text, ' ')::int2[])[1:array_length(con.conkey, 1)] = con.conkey
      )
  ),
  0,
  'every foreign key in app schema has a supporting non-partial index'
);

-- B1: local seed enables cash only
SELECT is(
  (SELECT enabled_payment_methods FROM app.settings WHERE city_id = '10000000-0000-4000-8000-000000000001'),
  ARRAY['cash']::text[],
  'B1: seed enables cash payment method only'
);

-- S4: auth.users.phone sync to app.profiles.phone only when confirmed
UPDATE auth.users
SET phone = '+201099990001', phone_confirmed_at = NULL
WHERE id = '99990000-0000-4000-8000-000000000001';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000001'),
  '+201099999999',
  'S4: unconfirmed auth.users.phone change does not overwrite profiles.phone'
);

UPDATE auth.users
SET phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000001';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000001'),
  '+201099990001',
  'S4: confirming auth.users.phone_confirmed_at syncs profiles.phone'
);

UPDATE auth.users
SET phone = '+201099990002', phone_confirmed_at = now()
WHERE id = '99990000-0000-4000-8000-000000000001';

SELECT is(
  (SELECT phone FROM app.profiles WHERE id = '99990000-0000-4000-8000-000000000001'),
  '+201099990002',
  'S4: confirmed auth.users.phone update syncs profiles.phone immediately'
);

-- S8: duplicate indexes removed and single immutable state helpers exist
SELECT hasnt_index(
  'app', 'order_events', 'ix_order_events_order_id',
  'S8: duplicate index ix_order_events_order_id is removed'
);

SELECT hasnt_index(
  'app', 'order_attachments', 'ix_order_attachments_order_id',
  'S8: duplicate index ix_order_attachments_order_id is removed'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'app'
      AND p.proname IN ('is_active_order_state', 'courier_can_see_customer')
      AND p.provolatile = 'i'
  ),
  2,
  'S8: immutable state helpers is_active_order_state and courier_can_see_customer exist'
);

SELECT * FROM finish();
ROLLBACK;
