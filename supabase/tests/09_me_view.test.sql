BEGIN;
SELECT plan(11);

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

-- View contract: exists, security_invoker = true, exact columns (role, name, city_id only)
SELECT has_view('api', 'me', 'api.me view exists');

SELECT is(
  (
    SELECT 'security_invoker=true' = ANY(c.reloptions)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'api' AND c.relname = 'me' AND c.relkind = 'v'
  ),
  true,
  'api.me uses security_invoker = true'
);

SELECT is(
  (
    SELECT array_agg(column_name::text ORDER BY ordinal_position)
    FROM information_schema.columns
    WHERE table_schema = 'api' AND table_name = 'me'
  ),
  ARRAY['role', 'name', 'city_id', 'phone', 'avatar_path']::text[],
  'api.me exposes role, name, city_id, own phone, avatar_path and nothing else'
);

-- Customer sees own row only
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT count(*)::int FROM api.me),
  1,
  'customer sees exactly 1 row in api.me'
);
SELECT is(
  (SELECT ARRAY[role, name, city_id::text] FROM api.me),
  ARRAY['customer', 'Dev Customer 1', '10000000-0000-4000-8000-000000000001']::text[],
  'customer sees own role, name, and city_id'
);
SELECT pg_temp.reset_actor();

-- Courier sees own row only
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (SELECT ARRAY[role, name, city_id::text] FROM api.me),
  ARRAY['courier', 'Dev Courier 1', '10000000-0000-4000-8000-000000000001']::text[],
  'courier sees own role, name, and city_id'
);
SELECT pg_temp.reset_actor();

-- Partner manager sees own row only
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000031');
SELECT is(
  (SELECT ARRAY[role, name, city_id::text] FROM api.me),
  ARRAY['partner_manager', 'Dev Partner Mgr 1', '10000000-0000-4000-8000-000000000001']::text[],
  'partner_manager sees own role, name, and city_id'
);
SELECT pg_temp.reset_actor();

-- Admin sees ONLY own row (even though RLS allows reading other city profiles)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (SELECT count(*)::int FROM api.me),
  1,
  'admin sees exactly 1 row (own row only) in api.me'
);
SELECT is(
  (SELECT ARRAY[role, name, city_id::text] FROM api.me),
  ARRAY['admin', 'Dev Admin 1', '10000000-0000-4000-8000-000000000001']::text[],
  'admin sees own role, name, and city_id'
);
SELECT pg_temp.reset_actor();

-- Anonymous caller has no SELECT privilege on api.me itself and is denied
SELECT is(
  has_table_privilege('anon', 'api.me', 'SELECT'),
  false,
  'anon has no SELECT privilege on api.me'
);

SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT count(*) FROM api.me$$,
  '42501', NULL,
  'anon cannot read api.me'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
