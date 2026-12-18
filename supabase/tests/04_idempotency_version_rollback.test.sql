BEGIN;
SELECT plan(21);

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

-- 1. Idempotency on create_order: same key twice returns identical result, 1 order, 1 event, 1 outbox row
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
DO $$
DECLARE
  v_key uuid := '55555555-0000-4000-8000-000000000001';
  v_r1  jsonb;
  v_r2  jsonb;
BEGIN
  v_r1 := api.create_order(v_key, '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Idem create', 9000, 'cash');
  v_r2 := api.create_order(v_key, '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Idem create', 9000, 'cash');
  INSERT INTO pg_temp.ctx VALUES
    ('oid', v_r1->>'id'),
    ('create_same', (v_r1 = v_r2)::text);
END $$;

SELECT is((SELECT v FROM pg_temp.ctx WHERE k = 'create_same'), 'true', 'create_order with same key returns stored result');

-- Same key with different arguments raises idempotency_mismatch (P0409)
SELECT throws_ok(
  $$SELECT api.create_order('55555555-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'DIFFERENT TEXT', 9000, 'cash')$$,
  'P0409', 'idempotency_mismatch',
  'create_order with same key and different arguments raises idempotency_mismatch'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT count(*)::int FROM app.order_events WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid')),
  1,
  'create_order repeated key writes exactly 1 order_events row'
);
SELECT is(
  (SELECT count(*)::int FROM app.outbox WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid')),
  1,
  'create_order repeated key writes exactly 1 outbox row'
);

-- 2. Idempotency on order_command: same key twice returns stored result, 1 additional event & outbox row
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE
  v_oid uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid');
  v_key uuid := '55555555-0000-4000-8000-000000000002';
  v_r1  jsonb;
  v_r2  jsonb;
BEGIN
  v_r1 := api.order_command(v_oid, 'start_review', 1, v_key, '{}'::jsonb);
  v_r2 := api.order_command(v_oid, 'start_review', 1, v_key, '{}'::jsonb);
  INSERT INTO pg_temp.ctx VALUES ('cmd_same', (v_r1 = v_r2)::text);
END $$;

SELECT is((SELECT v FROM pg_temp.ctx WHERE k = 'cmd_same'), 'true', 'order_command with same key returns stored result');

-- Same key with different arguments raises idempotency_mismatch (P0409)
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid'), 'approve', 2, '55555555-0000-4000-8000-000000000002', '{}'::jsonb)$$,
  'P0409', 'idempotency_mismatch',
  'order_command with same key and different action/args raises idempotency_mismatch'
);

-- 3. Stale version raises version_conflict (PT409) with DETAIL carrying current_version and current_state
DO $$
DECLARE
  v_oid    uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid');
  v_code   text;
  v_msg    text;
  v_detail text;
BEGIN
  BEGIN
    PERFORM api.order_command(v_oid, 'approve', 1, gen_random_uuid(), '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
  END;
  INSERT INTO pg_temp.ctx VALUES
    ('vc_code', COALESCE(v_code, '')),
    ('vc_msg', COALESCE(v_msg, '')),
    ('vc_detail', COALESCE(v_detail, ''));
END $$;
SELECT pg_temp.reset_actor();

SELECT is((SELECT v FROM pg_temp.ctx WHERE k = 'vc_code'), 'PT409', 'stale version raises SQLSTATE PT409');
SELECT is((SELECT v FROM pg_temp.ctx WHERE k = 'vc_msg'), 'version_conflict', 'stale version raises message version_conflict');
SELECT is(
  ((SELECT v FROM pg_temp.ctx WHERE k = 'vc_detail')::jsonb)->>'current_version' || ':' || (((SELECT v FROM pg_temp.ctx WHERE k = 'vc_detail')::jsonb)->>'current_state'),
  '2:in_review',
  'version_conflict DETAIL carries current_version (2) and current_state (in_review)'
);

SELECT is(
  (SELECT count(*)::int FROM app.order_events WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid')),
  2,
  'order_command repeated key writes exactly 1 new event (total 2)'
);
SELECT is(
  (SELECT count(*)::int FROM app.outbox WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid')),
  2,
  'order_command repeated key writes exactly 1 new outbox row (total 2)'
);

-- 4. Atomicity: if order_events insert fails, state change is rolled back
CREATE FUNCTION pg_temp.fail_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'injected_insert_failure';
END;
$$;

CREATE TRIGGER trg_test_fail_event
  BEFORE INSERT ON app.order_events
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_insert();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid'), 'approve', 2, gen_random_uuid(), '{}'::jsonb)$$,
  'P0001', 'injected_insert_failure',
  'injected failure on order_events insert aborts command'
);
SELECT pg_temp.reset_actor();

DROP TRIGGER trg_test_fail_event ON app.order_events;

SELECT is(
  (SELECT state || ':' || version FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid')),
  'in_review:2',
  'orders state and version rolled back when order_events insert failed'
);

-- 5. Atomicity: if outbox insert fails, state change AND event insert are rolled back
CREATE TRIGGER trg_test_fail_outbox
  BEFORE INSERT ON app.outbox
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_insert();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
BEGIN
  BEGIN
    PERFORM api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid'), 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
END $$;
SELECT pg_temp.reset_actor();

DROP TRIGGER trg_test_fail_outbox ON app.outbox;

SELECT is(
  (
    SELECT o.state || ':' || o.version || ':' || (SELECT count(*) FROM app.order_events e WHERE e.order_id = o.id)
    FROM app.orders o WHERE o.id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid')
  ),
  'in_review:2:2',
  'orders state, version, and order_events all rolled back when outbox insert failed'
);

-- 6. B3: Same idempotency key used by two DIFFERENT users succeeds independently
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
DO $$
DECLARE v_r jsonb;
BEGIN
  -- Reuse customer1's exact key '55555555-0000-4000-8000-000000000001' as customer2
  v_r := api.create_order(
    '55555555-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000003',
    'Customer 2 same key',
    8500,
    'cash'
  );
  INSERT INTO pg_temp.ctx VALUES ('oid2', v_r->>'id');
END $$;
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT (SELECT v FROM pg_temp.ctx WHERE k = 'oid2') <> (SELECT v FROM pg_temp.ctx WHERE k = 'oid')),
  true,
  'B3: same create_order idempotency_key used by another user creates a distinct order'
);

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000002');
SELECT is(
  (api.order_command(
    (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid2'),
    'start_review', 1, '55555555-0000-4000-8000-000000000002', '{}'::jsonb
  ))->>'state',
  'in_review',
  'B3: same order_command idempotency_key used by admin2 succeeds independently of admin1'
);
SELECT pg_temp.reset_actor();

-- 7. S6: claim_outbox configurable backoff base, cap, and max_attempts -> failed_at
-- Mark all prior outbox rows delivered except 1 specific row we test
DO $$
DECLARE
  v_target_id uuid;
  v_t0        timestamptz := now() + interval '1 minute';
  v_c1        app.outbox%ROWTYPE;
  v_c2        app.outbox%ROWTYPE;
  v_c3        app.outbox%ROWTYPE;
  v_c4_cnt    int;
  v_c5_cnt    int;
BEGIN
  SELECT id INTO v_target_id
  FROM app.outbox
  WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oid2')
  ORDER BY created_at DESC
  LIMIT 1;

  UPDATE app.outbox SET delivered_at = now() WHERE id <> v_target_id;
  INSERT INTO pg_temp.ctx VALUES ('ob_target', v_target_id::text);

  EXECUTE 'SET LOCAL ROLE service_role';

  -- Attempt 1: base 10s, cap 25s, max 3 -> available_at = t0 + 10s
  SELECT * INTO v_c1 FROM app.claim_outbox(10, v_t0, 10, 25, 3) LIMIT 1;
  INSERT INTO pg_temp.ctx VALUES ('s6_a1', (v_c1.id = v_target_id AND v_c1.attempts = 1 AND v_c1.available_at = v_t0 + interval '10 seconds' AND v_c1.failed_at IS NULL)::text);

  -- Attempt 2 at t0 + 10s -> backoff 20s -> available_at = t0 + 30s
  SELECT * INTO v_c2 FROM app.claim_outbox(10, v_t0 + interval '10 seconds', 10, 25, 3) LIMIT 1;
  INSERT INTO pg_temp.ctx VALUES ('s6_a2', (v_c2.id = v_target_id AND v_c2.attempts = 2 AND v_c2.available_at = v_t0 + interval '30 seconds' AND v_c2.failed_at IS NULL)::text);

  -- Attempt 3 at t0 + 30s -> backoff capped at 25s (not 30s) -> available_at = t0 + 55s
  SELECT * INTO v_c3 FROM app.claim_outbox(10, v_t0 + interval '30 seconds', 10, 25, 3) LIMIT 1;
  INSERT INTO pg_temp.ctx VALUES ('s6_a3', (v_c3.id = v_target_id AND v_c3.attempts = 3 AND v_c3.available_at = v_t0 + interval '55 seconds' AND v_c3.failed_at IS NULL)::text);

  -- After max attempts at t0 + 55s -> retired with failed_at, 0 rows claimed
  SELECT count(*)::int INTO v_c4_cnt FROM app.claim_outbox(10, v_t0 + interval '55 seconds', 10, 25, 3);
  INSERT INTO pg_temp.ctx VALUES ('s6_a4_cnt', v_c4_cnt::text);

  -- Never claimed again even 1 hour later
  SELECT count(*)::int INTO v_c5_cnt FROM app.claim_outbox(10, v_t0 + interval '1 hour', 10, 25, 3);
  INSERT INTO pg_temp.ctx VALUES ('s6_a5_cnt', v_c5_cnt::text);

  EXECUTE 'RESET ROLE';
END $$;

SELECT is((SELECT v FROM pg_temp.ctx WHERE k = 's6_a1'), 'true', 'S6: claim_outbox attempt 1 uses backoff_base_seconds (10s)');
SELECT is((SELECT v FROM pg_temp.ctx WHERE k = 's6_a2'), 'true', 'S6: claim_outbox attempt 2 uses 2 * backoff_base_seconds (20s)');
SELECT is((SELECT v FROM pg_temp.ctx WHERE k = 's6_a3'), 'true', 'S6: claim_outbox attempt 3 caps backoff at backoff_cap_seconds (25s)');
SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 's6_a4_cnt') || ':' ||
  (SELECT (failed_at IS NOT NULL)::text FROM app.outbox WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'ob_target')),
  '0:true',
  'S6: after max_attempts, claim_outbox sets failed_at and returns 0 rows'
);
SELECT is(
  (SELECT v FROM pg_temp.ctx WHERE k = 's6_a5_cnt'),
  '0',
  'S6: failed outbox row is never claimed again'
);

SELECT * FROM finish();
ROLLBACK;
