BEGIN;
SELECT plan(12);

-- Orders here go through the office; the automatic path is tested in 17_auto_dispatch.
UPDATE app.settings SET auto_dispatch = false;

CREATE FUNCTION pg_temp.act_as(p_user_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END;
$$;

-- Testers order outside the hours; everyone else is refused.
UPDATE app.settings SET open_minute = 10, close_minute = 11;
UPDATE app.profiles SET tester = true WHERE id = '30000000-0000-4000-8000-000000000011';

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000003', 'Late bread', 5000, 'cash')$$,
  'PT422', 'guard_failed:service_closed', 'a customer cannot order while closed'
);
RESET ROLE;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT lives_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Late bread', 5000, 'cash')$$,
  'a tester can order while closed'
);
RESET ROLE;
UPDATE app.settings SET open_minute = NULL, close_minute = NULL;

-- The inbox: only the service role records; a repeat of the same event adds nothing.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.record_notifications('[]'::jsonb)$$,
  '42501', NULL, 'customers cannot write notifications'
);
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT is(
  api.record_notifications(jsonb_build_array(
    jsonb_build_object('user_id', '30000000-0000-4000-8000-000000000011', 'order_id', '', 'event_id', '90000000-0000-4000-8000-000000000001',
      'action', 'approve', 'title', 'طلبك اتقبل', 'body', 'بندور على مندوب قريب منك.'),
    jsonb_build_object('user_id', '30000000-0000-4000-8000-000000000012', 'order_id', '', 'event_id', '90000000-0000-4000-8000-000000000001',
      'action', 'approve', 'title', 'طلبك اتقبل', 'body', 'بندور على مندوب قريب منك.')
  )),
  2, 'the relay records one row per person'
);
SELECT is(
  api.record_notifications(jsonb_build_array(
    jsonb_build_object('user_id', '30000000-0000-4000-8000-000000000011', 'order_id', '', 'event_id', '90000000-0000-4000-8000-000000000001',
      'action', 'approve', 'title', 'طلبك اتقبل', 'body', 'بندور على مندوب قريب منك.')
  )),
  0, 'a retried event adds nothing'
);
SELECT throws_ok(
  $$SELECT api.my_notifications()$$,
  '42501', NULL, 'the inbox is for signed-in people, not the service key'
);
RESET ROLE;

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is((api.my_notifications())->>'unread', '1', 'one unread for customer 1');
SELECT is(jsonb_array_length((api.my_notifications())->'items'), 1, 'customer 1 sees only their own');
SELECT is((api.my_notifications())->'items'->0->>'title', 'طلبك اتقبل', 'with its words');
SELECT is(api.read_my_notifications(), 1, 'marking read touches the unread one');
SELECT is((api.my_notifications())->>'unread', '0', 'then nothing is unread');
SELECT throws_ok($$SELECT * FROM app.notifications$$, '42501', NULL, 'the table itself is closed');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
