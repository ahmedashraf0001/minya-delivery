BEGIN;
SELECT plan(16);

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
GRANT ALL ON TABLE pg_temp.ctx TO authenticated, service_role;

-- Hours: the seed city has none, so it is always open.
SELECT is((api.app_config())->>'open_now', 'true', 'no hours means always open');

-- A window that ends before now (Cairo time): closed.
DO $$
DECLARE
  v_minute int := extract(hour FROM now() AT TIME ZONE 'Africa/Cairo')::int * 60
                + extract(minute FROM now() AT TIME ZONE 'Africa/Cairo')::int;
BEGIN
  IF v_minute >= 2 THEN
    UPDATE app.settings SET open_minute = 0, close_minute = v_minute - 1;
  ELSE
    UPDATE app.settings SET open_minute = 10, close_minute = 20;
  END IF;
END $$;

SELECT is((api.app_config())->>'open_now', 'false', 'outside the hours the city is closed');
SELECT isnt((api.app_config())->>'opens_at', NULL, 'closed: says when it opens');

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Late bread', 5000, 'cash')$$,
  'PT422', 'guard_failed:service_closed', 'no new order while closed'
);
SELECT pg_temp.reset_actor();

UPDATE app.settings SET open_minute = 0, close_minute = 1440;
SELECT is((api.app_config())->>'open_now', 'true', 'inside the hours the city is open');

SET LOCAL ROLE service_role;
SELECT ok((api.app_config()) ? 'min_customer_version', 'the edge reads the app config with the service key');
RESET ROLE;

-- Ratings. An order of customer 1, then delivered (set directly: the transitions are tested elsewhere).
DO $$
DECLARE
  v_oid uuid;
BEGIN
  PERFORM pg_temp.act_as('30000000-0000-4000-8000-000000000011');
  v_oid := ((api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Rate me', 5000, 'cash'))->>'id')::uuid;
  PERFORM pg_temp.reset_actor();
  INSERT INTO pg_temp.ctx VALUES ('order', v_oid::text);
END $$;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  format($$SELECT api.rate_order(%L, 5)$$, (SELECT v FROM pg_temp.ctx WHERE k = 'order')),
  'PT422', 'guard_failed:not_delivered', 'no rating before delivery'
);
SELECT pg_temp.reset_actor();

ALTER TABLE app.orders DISABLE TRIGGER USER;
UPDATE app.orders SET state = 'delivered' WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'order');
ALTER TABLE app.orders ENABLE TRIGGER USER;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  format($$SELECT api.rate_order(%L, 4, ARRAY['fast', 'rude'])$$, (SELECT v FROM pg_temp.ctx WHERE k = 'order')),
  'PT400', 'validation_failed:tags', 'unknown tags are refused'
);
SELECT lives_ok(
  format($$SELECT api.rate_order(%L, 4, ARRAY['fast', 'polite', 'fast'])$$, (SELECT v FROM pg_temp.ctx WHERE k = 'order')),
  'the customer rates a delivered order'
);
SELECT throws_ok(
  format($$SELECT api.rate_order(%L, 5)$$, (SELECT v FROM pg_temp.ctx WHERE k = 'order')),
  'PT422', 'guard_failed:already_rated', 'one rating per order'
);
SELECT is(
  (api.my_order_rating((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'order')))->'rating'->>'stars', '4',
  'the customer reads back the rating'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT throws_ok(
  format($$SELECT api.rate_order(%L, 1)$$, (SELECT v FROM pg_temp.ctx WHERE k = 'order')),
  'PT404', 'not_found', 'another customer cannot rate it'
);
SELECT pg_temp.reset_actor();

-- Deleting the account: refused with an open order, then done.
DO $$
DECLARE
  v_oid uuid;
BEGIN
  PERFORM pg_temp.act_as('30000000-0000-4000-8000-000000000011');
  v_oid := ((api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Still open', 5000, 'cash'))->>'id')::uuid;
  PERFORM pg_temp.reset_actor();
  INSERT INTO pg_temp.ctx VALUES ('open', v_oid::text);
END $$;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok($$SELECT api.delete_my_account()$$, 'PT422', 'guard_failed:order_open', 'not while an order is open');
SELECT pg_temp.reset_actor();

ALTER TABLE app.orders DISABLE TRIGGER USER;
UPDATE app.orders SET state = 'cancelled' WHERE customer_id = '30000000-0000-4000-8000-000000000011'
  AND state NOT IN ('delivered', 'cancelled', 'unavailable', 'refused', 'failed');
ALTER TABLE app.orders ENABLE TRIGGER USER;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT lives_ok($$SELECT api.delete_my_account()$$, 'the customer deletes the account');
SELECT pg_temp.reset_actor();

SELECT ok(
  (SELECT phone IS NULL AND banned_until = 'infinity' FROM auth.users WHERE id = '30000000-0000-4000-8000-000000000011')
  AND (SELECT phone IS NULL AND name = '' FROM app.profiles WHERE id = '30000000-0000-4000-8000-000000000011')
  AND NOT EXISTS (
    SELECT 1 FROM app.addresses a
    WHERE a.customer_id = '30000000-0000-4000-8000-000000000011'
      AND NOT EXISTS (SELECT 1 FROM app.orders o WHERE o.address_id = a.id)
  ),
  'sign-in closed, name and phone gone, unused addresses removed'
);

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'After delete', 5000, 'cash')$$,
  'PT403', NULL, 'a token from before the deletion cannot order'
);
SELECT pg_temp.reset_actor();

SELECT * FROM finish();
ROLLBACK;
