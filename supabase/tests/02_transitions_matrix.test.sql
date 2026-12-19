BEGIN;
SELECT plan(56);

-- These checks drive every order through the office; the automatic path has its own rows below and its own file.
UPDATE app.settings SET auto_dispatch = false;

-- Helpers local to this transaction (pg_temp) to impersonate roles via SET LOCAL ROLE + JWT claims.
CREATE FUNCTION pg_temp.act_as(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END;
$$;

CREATE FUNCTION pg_temp.reset_actor()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE 'RESET ROLE';
END;
$$;

-- Literal list of all 64 expected transitions from docs/ORDER_STATES.md (independent of app.order_transitions).
CREATE TEMP TABLE pg_temp.expected_transitions (
  from_state text NOT NULL,
  action text NOT NULL,
  to_state text NOT NULL,
  actor_role text NOT NULL,
  reason_required boolean NOT NULL
);

INSERT INTO pg_temp.expected_transitions (from_state, action, to_state, actor_role, reason_required) VALUES
  -- Transitions (39 rows)
  ('new',           'create_order',       'submitted',     'customer', false),
  ('new',           'create_order',       'submitted',     'admin',    false),
  ('submitted',     'start_review',       'in_review',     'admin',    false),
  ('in_review',     'approve',            'approved',      'admin',    false),
  ('in_review',     'mark_unavailable',   'unavailable',   'admin',    true),
  ('approved',      'offer',              'offered',       'admin',    false),
  ('offered',       'accept_offer',       'accepted',      'courier',  false),
  ('offered',       'decline_offer',      'approved',      'courier',  false),
  ('offered',       'expire_offer',       'approved',      'system',   false),
  ('accepted',      'arrive_at_source',   'at_source',     'courier',  false),
  ('accepted',      'reassign',           'approved',      'admin',    true),
  ('at_source',     'reassign',           'approved',      'admin',    true),
  ('at_source',     'enter_price',        'price_pending', 'courier',  false),
  ('price_pending', 'mark_purchased',     'purchased',     'courier',  false),
  ('at_source',     'mark_unavailable',   'unavailable',   'admin',    true),
  ('price_pending', 'mark_unavailable',   'unavailable',   'admin',    true),
  ('purchased',     'start_delivery',     'on_the_way',    'courier',  false),
  ('on_the_way',    'arrive_at_customer', 'arrived',       'courier',  false),
  ('arrived',       'mark_delivered',     'delivered',     'courier',  false),
  ('arrived',       'mark_refused',       'refused',       'admin',    true),
  ('on_the_way',    'mark_failed',        'failed',        'admin',    true),
  ('arrived',       'mark_failed',        'failed',        'admin',    true),
  -- Cancel before purchased: customer & admin, no reason required (14 rows)
  ('submitted',     'cancel',             'cancelled',     'customer', false),
  ('in_review',     'cancel',             'cancelled',     'customer', false),
  ('approved',      'cancel',             'cancelled',     'customer', false),
  ('offered',       'cancel',             'cancelled',     'customer', false),
  ('accepted',      'cancel',             'cancelled',     'customer', false),
  ('at_source',     'cancel',             'cancelled',     'customer', false),
  ('price_pending', 'cancel',             'cancelled',     'customer', false),
  ('submitted',     'cancel',             'cancelled',     'admin',    false),
  ('in_review',     'cancel',             'cancelled',     'admin',    false),
  ('approved',      'cancel',             'cancelled',     'admin',    false),
  ('offered',       'cancel',             'cancelled',     'admin',    false),
  ('accepted',      'cancel',             'cancelled',     'admin',    false),
  ('at_source',     'cancel',             'cancelled',     'admin',    false),
  ('price_pending', 'cancel',             'cancelled',     'admin',    false),
  -- Cancel at/after purchased: admin only, reason required (3 rows)
  ('purchased',     'cancel',             'cancelled',     'admin',    true),
  ('on_the_way',    'cancel',             'cancelled',     'admin',    true),
  ('arrived',       'cancel',             'cancelled',     'admin',    true),
  -- State-keeping actions (4 rows)
  ('in_review',     'ask_clarification',    'in_review',     'admin',    false),
  ('in_review',     'answer_clarification', 'in_review',     'customer', false),
  ('price_pending', 'enter_price',          'price_pending', 'courier',  false),
  ('price_pending', 'approve_price',        'price_pending', 'customer', false),
  -- Automatic dispatch and the price answer (6 rows)
  ('submitted',     'auto_approve',         'approved',      'system',   false),
  ('approved',      'offer',                'offered',       'system',   false),
  ('approved',      'give_up',              'unavailable',   'system',   true),
  ('price_pending', 'reject_price',         'cancelled',     'customer', false),
  ('price_pending', 'approve_price',        'price_pending', 'courier',  false),
  ('price_pending', 'reject_price',         'cancelled',     'courier',  false),
  -- The courier's flow (15 rows)
  ('accepted',      'report_problem',       'accepted',      'courier',  false),
  ('at_source',     'report_problem',       'at_source',     'courier',  false),
  ('price_pending', 'report_problem',       'price_pending', 'courier',  false),
  ('purchased',     'report_problem',       'purchased',     'courier',  false),
  ('on_the_way',    'report_problem',       'on_the_way',    'courier',  false),
  ('arrived',       'report_problem',       'arrived',       'courier',  false),
  ('at_source',     'close_unavailable',    'unavailable',   'courier',  true),
  ('price_pending', 'close_unavailable',    'unavailable',   'courier',  true),
  ('purchased',     'move_drop',            'purchased',     'courier',  false),
  ('on_the_way',    'move_drop',            'on_the_way',    'courier',  false),
  ('arrived',       'move_drop',            'arrived',       'courier',  false),
  ('accepted',      'set_purchase_shop',    'accepted',      'courier',  false),
  ('at_source',     'set_purchase_shop',    'at_source',     'courier',  false),
  ('price_pending', 'set_purchase_shop',    'price_pending', 'courier',  false),
  ('delivered',     'report_not_received',  'delivered',     'customer', false);

-- A shop for set_purchase_shop in the success loop below.
INSERT INTO app.shops (id, city_id, name, category, point)
VALUES (
  'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'محل المصفوفة', 'grocery',
  extensions.ST_SetSRID(extensions.ST_MakePoint(31.33, 30.52), 4326)
);

-- Two-way comparison between literal expected_transitions and app.order_transitions
SELECT is(
  (SELECT count(*)::int FROM pg_temp.expected_transitions),
  64,
  'B3: literal expected_transitions contains all 64 rows from docs/ORDER_STATES.md'
);

SELECT is(
  (
    SELECT count(*)::int FROM (
      SELECT from_state, action, to_state, actor_role, reason_required FROM pg_temp.expected_transitions
      EXCEPT
      SELECT from_state, action, to_state, actor_role, reason_required FROM app.order_transitions
    ) missing_in_db
  ),
  0,
  'B3: every expected transition row exists identically in app.order_transitions'
);

SELECT is(
  (
    SELECT count(*)::int FROM (
      SELECT from_state, action, to_state, actor_role, reason_required FROM app.order_transitions
      EXCEPT
      SELECT from_state, action, to_state, actor_role, reason_required FROM pg_temp.expected_transitions
    ) extra_in_db
  ),
  0,
  'B3: app.order_transitions has no unexpected or mutated rows compared to literal list'
);

-- Helper: build a fresh order in any target state using ONLY real api commands
CREATE FUNCTION pg_temp.make_order_in_state(
  p_target_state text,
  p_courier_id uuid DEFAULT '30000000-0000-4000-8000-000000000021',
  p_budget bigint DEFAULT 10000,
  p_quoted bigint DEFAULT 9000
)
RETURNS TABLE(order_id uuid, current_version int)
LANGUAGE plpgsql
AS $$
DECLARE
  v_city_id   uuid := '10000000-0000-4000-8000-000000000001';
  v_addr_id   uuid := '40000000-0000-4000-8000-000000000001';
  v_cust_id   uuid := '30000000-0000-4000-8000-000000000011';
  v_admin_id  uuid := '30000000-0000-4000-8000-000000000001';
  v_res       jsonb;
  v_oid       uuid;
  v_ver       int;
BEGIN
  IF p_target_state IN ('offered','accepted','at_source','price_pending','purchased','on_the_way','arrived','delivered','refused','failed') THEN
    IF NOT EXISTS (SELECT 1 FROM app.shifts WHERE courier_id = p_courier_id AND ended_at IS NULL) THEN
      PERFORM pg_temp.act_as(p_courier_id);
      PERFORM api.start_shift();
      PERFORM pg_temp.reset_actor();
    END IF;
  END IF;

  -- submitted
  PERFORM pg_temp.act_as(v_cust_id);
  v_res := api.create_order(gen_random_uuid(), v_city_id, v_addr_id, 'Matrix test order', p_budget, 'cash');
  v_oid := (v_res->>'id')::uuid;
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'submitted' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- cancelled (from submitted)
  IF p_target_state = 'cancelled' THEN
    PERFORM pg_temp.act_as(v_cust_id);
    v_res := api.order_command(v_oid, 'cancel', v_ver, gen_random_uuid(), '{}'::jsonb);
    v_ver := (v_res->>'version')::int;
    PERFORM pg_temp.reset_actor();
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- in_review
  PERFORM pg_temp.act_as(v_admin_id);
  v_res := api.order_command(v_oid, 'start_review', v_ver, gen_random_uuid(), '{}'::jsonb);
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'in_review' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- unavailable (from in_review)
  IF p_target_state = 'unavailable' THEN
    PERFORM pg_temp.act_as(v_admin_id);
    v_res := api.order_command(v_oid, 'mark_unavailable', v_ver, gen_random_uuid(), '{"reason":"out of stock"}'::jsonb);
    v_ver := (v_res->>'version')::int;
    PERFORM pg_temp.reset_actor();
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- approved
  PERFORM pg_temp.act_as(v_admin_id);
  v_res := api.order_command(v_oid, 'approve', v_ver, gen_random_uuid(), '{}'::jsonb);
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'approved' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- offered
  PERFORM pg_temp.act_as(v_admin_id);
  v_res := api.order_command(v_oid, 'offer', v_ver, gen_random_uuid(), jsonb_build_object('courier_id', p_courier_id));
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'offered' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- accepted
  PERFORM pg_temp.act_as(p_courier_id);
  v_res := api.order_command(v_oid, 'accept_offer', v_ver, gen_random_uuid(), '{}'::jsonb);
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'accepted' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- at_source
  PERFORM pg_temp.act_as(p_courier_id);
  v_res := api.order_command(v_oid, 'arrive_at_source', v_ver, gen_random_uuid(), '{}'::jsonb);
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'at_source' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- price_pending
  PERFORM pg_temp.act_as(p_courier_id);
  v_res := api.order_command(v_oid, 'enter_price', v_ver, gen_random_uuid(), jsonb_build_object('quoted_price_piastres', p_quoted));
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'price_pending' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- purchased: the customer agreed to the price on the phone first
  PERFORM pg_temp.act_as(p_courier_id);
  v_res := api.order_command(v_oid, 'approve_price', v_ver, gen_random_uuid(), '{"by":"phone"}'::jsonb);
  v_ver := (v_res->>'version')::int;
  v_res := api.order_command(
    v_oid, 'mark_purchased', v_ver, gen_random_uuid(),
    jsonb_build_object('receipt_attachment_path', 'orders/' || v_oid::text || '/r1.jpg')
  );
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'purchased' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- on_the_way
  PERFORM pg_temp.act_as(p_courier_id);
  v_res := api.order_command(v_oid, 'start_delivery', v_ver, gen_random_uuid(), '{}'::jsonb);
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'on_the_way' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- failed (from on_the_way)
  IF p_target_state = 'failed' THEN
    PERFORM pg_temp.act_as(v_admin_id);
    v_res := api.order_command(v_oid, 'mark_failed', v_ver, gen_random_uuid(), '{"reason":"unreachable"}'::jsonb);
    v_ver := (v_res->>'version')::int;
    PERFORM pg_temp.reset_actor();
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- arrived
  PERFORM pg_temp.act_as(p_courier_id);
  v_res := api.order_command(v_oid, 'arrive_at_customer', v_ver, gen_random_uuid(), '{}'::jsonb);
  v_ver := (v_res->>'version')::int;
  PERFORM pg_temp.reset_actor();
  IF p_target_state = 'arrived' THEN
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- refused
  IF p_target_state = 'refused' THEN
    PERFORM pg_temp.act_as(v_admin_id);
    v_res := api.order_command(v_oid, 'mark_refused', v_ver, gen_random_uuid(), '{"reason":"customer refused"}'::jsonb);
    v_ver := (v_res->>'version')::int;
    PERFORM pg_temp.reset_actor();
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  -- delivered
  IF p_target_state = 'delivered' THEN
    PERFORM pg_temp.act_as(p_courier_id);
    v_res := api.order_command(v_oid, 'mark_delivered', v_ver, gen_random_uuid(), jsonb_build_object('collected_piastres', p_quoted + 1500));
    v_ver := (v_res->>'version')::int;
    PERFORM pg_temp.reset_actor();
    RETURN QUERY SELECT v_oid, v_ver; RETURN;
  END IF;

  RAISE EXCEPTION 'Unknown target state: %', p_target_state;
END;
$$;

-- Success loop driven by literal pg_temp.expected_transitions (NOT app.order_transitions)
DO $$
DECLARE
  v_city_id   uuid := '10000000-0000-4000-8000-000000000001';
  v_addr_id   uuid := '40000000-0000-4000-8000-000000000001';
  v_cust_id   uuid := '30000000-0000-4000-8000-000000000011';
  v_admin_id  uuid := '30000000-0000-4000-8000-000000000001';
  v_cour_id   uuid := '30000000-0000-4000-8000-000000000021';
  v_t         record;
  v_o         record;
  v_actor_uid uuid;
  v_payload   jsonb;
  v_res       jsonb;
  v_exp_cnt   int;
  v_ok_count  int := 0;
  v_reason_ok int := 0;
  v_code      text;
  v_err       text;
BEGIN
  PERFORM pg_temp.act_as(v_cour_id);
  PERFORM api.start_shift();
  PERFORM pg_temp.reset_actor();

  FOR v_t IN SELECT * FROM pg_temp.expected_transitions ORDER BY from_state, action, actor_role LOOP
    BEGIN
      IF v_t.from_state = 'new' THEN
        IF v_t.actor_role = 'customer' THEN
          PERFORM pg_temp.act_as(v_cust_id);
          v_res := api.create_order(gen_random_uuid(), v_city_id, v_addr_id, 'Allowed create customer', 10000, 'cash');
        ELSE
          PERFORM pg_temp.act_as(v_admin_id);
          v_res := api.create_order(gen_random_uuid(), v_city_id, v_addr_id, 'Allowed create admin', 10000, 'cash', NULL, NULL, NULL, NULL, v_cust_id);
        END IF;
        PERFORM pg_temp.reset_actor();
        IF (v_res->>'state') <> v_t.to_state THEN
          RAISE EXCEPTION 'Expected state % got %', v_t.to_state, v_res->>'state';
        END IF;
      ELSIF v_t.actor_role = 'system' AND v_t.action IN ('auto_approve', 'offer', 'give_up') THEN
        -- The automatic path: a customer's order in a city that dispatches by itself.
        UPDATE app.settings SET auto_dispatch = true WHERE city_id = v_city_id;
        PERFORM pg_temp.act_as(v_cust_id);
        v_res := api.create_order(gen_random_uuid(), v_city_id, v_addr_id, 'Allowed auto order', 10000, 'cash');
        PERFORM pg_temp.reset_actor();
        UPDATE app.settings SET auto_dispatch = false WHERE city_id = v_city_id;
        IF v_t.action = 'auto_approve' THEN
          IF (v_res->>'state') <> 'approved' OR (v_res->>'version')::int <> 2 THEN
            RAISE EXCEPTION 'auto_approve failed: state=% version=%', v_res->>'state', v_res->>'version';
          END IF;
        ELSIF v_t.action = 'offer' THEN
          UPDATE app.settings SET auto_dispatch = true WHERE city_id = v_city_id;
          EXECUTE 'SET LOCAL ROLE service_role';
          v_res := app.system_offer((v_res->>'id')::uuid, v_cour_id);
          EXECUTE 'RESET ROLE';
          IF (v_res->>'state') <> 'offered' THEN
            RAISE EXCEPTION 'system offer failed: state=%', v_res->>'state';
          END IF;
        ELSE
          BEGIN
            PERFORM app.apply_order_action((v_res->>'id')::uuid, NULL, 'system', 'give_up', '{}'::jsonb);
            RAISE EXCEPTION 'Expected guard_failed:reason_required for give_up';
          EXCEPTION WHEN OTHERS THEN
            IF SQLSTATE = 'PT422' AND SQLERRM = 'guard_failed:reason_required' THEN
              v_reason_ok := v_reason_ok + 1;
            ELSE
              RAISE;
            END IF;
          END;
          UPDATE app.settings SET auto_dispatch = true WHERE city_id = v_city_id;
          UPDATE app.order_events SET created_at = now() - interval '11 minutes'
          WHERE order_id = (v_res->>'id')::uuid;
          EXECUTE 'SET LOCAL ROLE service_role';
          IF NOT app.system_give_up((v_res->>'id')::uuid) THEN
            RAISE EXCEPTION 'give_up did not happen';
          END IF;
          EXECUTE 'RESET ROLE';
          IF (SELECT state FROM app.orders WHERE id = (v_res->>'id')::uuid) <> 'unavailable' THEN
            RAISE EXCEPTION 'give_up failed';
          END IF;
        END IF;
      ELSIF v_t.actor_role = 'system' AND v_t.action = 'expire_offer' THEN
        SELECT * INTO v_o FROM pg_temp.make_order_in_state('offered', v_cour_id);
        EXECUTE 'SET LOCAL ROLE service_role';
        v_exp_cnt := app.expire_offers(now() + interval '2 minutes');
        EXECUTE 'RESET ROLE';
        IF v_exp_cnt <> 1 OR (SELECT state FROM app.orders WHERE id = v_o.order_id) <> 'approved' THEN
          RAISE EXCEPTION 'expire_offer failed: count=% state=%', v_exp_cnt, (SELECT state FROM app.orders WHERE id = v_o.order_id);
        END IF;
      ELSE
        SELECT * INTO v_o FROM pg_temp.make_order_in_state(v_t.from_state, v_cour_id);

        IF v_t.action = 'mark_purchased' THEN
          PERFORM pg_temp.act_as(v_cour_id);
          v_res := api.order_command(v_o.order_id, 'approve_price', v_o.current_version, gen_random_uuid(), '{"by":"phone"}'::jsonb);
          v_o.current_version := (v_res->>'version')::int;
          PERFORM pg_temp.reset_actor();
        END IF;

        IF v_t.action = 'answer_clarification' THEN
          PERFORM pg_temp.act_as(v_admin_id);
          v_res := api.order_command(v_o.order_id, 'ask_clarification', v_o.current_version, gen_random_uuid(), '{"question":"Which brand?"}'::jsonb);
          v_o.current_version := (v_res->>'version')::int;
          PERFORM pg_temp.reset_actor();
        END IF;

        v_actor_uid := CASE v_t.actor_role
          WHEN 'customer' THEN v_cust_id
          WHEN 'admin'    THEN v_admin_id
          WHEN 'courier'  THEN v_cour_id
        END;

        -- If reason_required = true, first confirm missing reason raises guard_failed:reason_required
        IF v_t.reason_required THEN
          BEGIN
            PERFORM pg_temp.act_as(v_actor_uid);
            PERFORM api.order_command(v_o.order_id, v_t.action, v_o.current_version, gen_random_uuid(), '{}'::jsonb);
            PERFORM pg_temp.reset_actor();
            RAISE EXCEPTION 'Expected guard_failed:reason_required for %/%/%', v_t.from_state, v_t.action, v_t.actor_role;
          EXCEPTION WHEN OTHERS THEN
            v_code := SQLSTATE;
            v_err := SQLERRM;
            PERFORM pg_temp.reset_actor();
            IF v_code = 'PT422' AND v_err = 'guard_failed:reason_required' THEN
              v_reason_ok := v_reason_ok + 1;
            ELSE
              RAISE EXCEPTION 'Expected PT422/guard_failed:reason_required for %/%/%, got %/%',
                v_t.from_state, v_t.action, v_t.actor_role, v_code, v_err;
            END IF;
          END;
        END IF;

        v_payload := CASE v_t.action
          WHEN 'offer'                THEN jsonb_build_object('courier_id', v_cour_id)
          WHEN 'enter_price'          THEN '{"quoted_price_piastres": 9500}'::jsonb
          WHEN 'mark_purchased'       THEN jsonb_build_object('receipt_attachment_path', 'orders/' || v_o.order_id::text || '/ok.jpg')
          WHEN 'mark_delivered'       THEN '{"collected_piastres": 10500}'::jsonb
          WHEN 'ask_clarification'    THEN '{"question": "Clarify size?"}'::jsonb
          WHEN 'answer_clarification' THEN '{"answer": "Large"}'::jsonb
          WHEN 'report_problem'       THEN '{"kind": "other"}'::jsonb
          WHEN 'close_unavailable'    THEN '{"reason": "shop_closed"}'::jsonb
          WHEN 'move_drop'            THEN '{"lat": 30.52, "lng": 31.33}'::jsonb
          WHEN 'set_purchase_shop'    THEN '{"shop_id": "a0000000-0000-4000-8000-000000000001"}'::jsonb
          ELSE CASE WHEN v_t.actor_role = 'courier' AND v_t.action IN ('approve_price', 'reject_price')
                    THEN '{"by":"phone"}'::jsonb
               WHEN v_t.reason_required THEN '{"reason":"valid reason"}'::jsonb ELSE '{}'::jsonb END
        END;

        PERFORM pg_temp.act_as(v_actor_uid);
        v_res := api.order_command(v_o.order_id, v_t.action, v_o.current_version, gen_random_uuid(), v_payload);
        PERFORM pg_temp.reset_actor();

        IF (v_res->>'state') <> v_t.to_state OR (v_res->>'version')::int <> v_o.current_version + 1 THEN
          RAISE EXCEPTION 'Transition %/%/% failed: got state=% ver=%', v_t.from_state, v_t.action, v_t.actor_role, v_res->>'state', v_res->>'version';
        END IF;
      END IF;

      RAISE EXCEPTION '__subtest_ok__';
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_temp.reset_actor();
      IF SQLERRM = '__subtest_ok__' THEN
        v_ok_count := v_ok_count + 1;
      ELSE
        RAISE EXCEPTION 'Allowed transition failed (% -> % via % by %): % [%]',
          v_t.from_state, v_t.to_state, v_t.action, v_t.actor_role, SQLERRM, SQLSTATE;
      END IF;
    END;
  END LOOP;

  CREATE TEMP TABLE pg_temp.allowed_results (ok_count int, reason_ok int);
  INSERT INTO pg_temp.allowed_results VALUES (v_ok_count, v_reason_ok);
END $$;

SELECT is(
  (SELECT ok_count FROM pg_temp.allowed_results),
  64,
  'B3: all 64 literal expected transitions succeed for their actors'
);

SELECT is(
  (SELECT reason_ok FROM pg_temp.allowed_results),
  (SELECT count(*)::int FROM pg_temp.expected_transitions WHERE reason_required = true),
  'B3: every reason_required transition enforces guard_failed:reason_required when reason omitted'
);

-- Verify create_order fails with transition_not_allowed (PT403) for courier and partner_manager
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Nope', 5000, 'cash')$$,
  'PT403',
  'transition_not_allowed',
  'courier cannot create_order (transition_not_allowed)'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000031');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Nope', 5000, 'cash')$$,
  'PT403',
  'transition_not_allowed',
  'partner_manager cannot create_order (transition_not_allowed)'
);
SELECT pg_temp.reset_actor();

-- B3: Cross-user ownership enforcement:
-- courier2 sending EVERY courier action on courier1's active/offered order MUST get PT404 not_found
-- customer2 sending EVERY customer action on customer1's order MUST get PT404 not_found
CREATE TEMP TABLE pg_temp.cross_owner_results (kind text, checked int, failures int);
DO $$
DECLARE
  v_cour1   uuid := '30000000-0000-4000-8000-000000000021';
  v_cour2   uuid := '30000000-0000-4000-8000-000000000022';
  v_cust2   uuid := '30000000-0000-4000-8000-000000000012';
  v_admin   uuid := '30000000-0000-4000-8000-000000000001';
  v_t       record;
  v_o       record;
  v_payload jsonb;
  v_code    text;
  v_err     text;
  v_c_chk   int := 0;
  v_c_fail  int := 0;
  v_u_chk   int := 0;
  v_u_fail  int := 0;
BEGIN
  -- Courier2 against every courier action on courier1's order
  FOR v_t IN
    SELECT * FROM pg_temp.expected_transitions
    WHERE actor_role = 'courier' AND from_state <> 'new'
    ORDER BY from_state, action
  LOOP
    v_c_chk := v_c_chk + 1;
    BEGIN
      SELECT * INTO v_o FROM pg_temp.make_order_in_state(v_t.from_state, v_cour1);
      v_payload := CASE v_t.action
        WHEN 'enter_price'    THEN '{"quoted_price_piastres": 9500}'::jsonb
        WHEN 'mark_purchased' THEN jsonb_build_object('receipt_attachment_path', 'orders/' || v_o.order_id::text || '/x.jpg')
        WHEN 'mark_delivered' THEN '{"collected_piastres": 10500}'::jsonb
        ELSE '{}'::jsonb
      END;

      BEGIN
        PERFORM pg_temp.act_as(v_cour2);
        PERFORM api.order_command(v_o.order_id, v_t.action, v_o.current_version, gen_random_uuid(), v_payload);
        PERFORM pg_temp.reset_actor();
        v_c_fail := v_c_fail + 1;
      EXCEPTION WHEN OTHERS THEN
        v_code := SQLSTATE;
        v_err := SQLERRM;
        PERFORM pg_temp.reset_actor();
        IF NOT (v_code = 'PT404' AND v_err = 'not_found') THEN
          v_c_fail := v_c_fail + 1;
          RAISE NOTICE 'courier2 on (%, %) expected PT404/not_found, got %/%', v_t.from_state, v_t.action, v_code, v_err;
        END IF;
      END;

      RAISE EXCEPTION '__cross_done__';
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_temp.reset_actor();
      IF SQLERRM <> '__cross_done__' THEN RAISE; END IF;
    END;
  END LOOP;

  -- Customer2 against every customer action on customer1's order
  FOR v_t IN
    SELECT * FROM pg_temp.expected_transitions
    WHERE actor_role = 'customer' AND from_state <> 'new'
    ORDER BY from_state, action
  LOOP
    v_u_chk := v_u_chk + 1;
    BEGIN
      SELECT * INTO v_o FROM pg_temp.make_order_in_state(v_t.from_state, v_cour1);
      IF v_t.action = 'answer_clarification' THEN
        PERFORM pg_temp.act_as(v_admin);
        PERFORM api.order_command(v_o.order_id, 'ask_clarification', v_o.current_version, gen_random_uuid(), '{"question":"Q?"}'::jsonb);
        v_o.current_version := v_o.current_version + 1;
        PERFORM pg_temp.reset_actor();
      END IF;
      v_payload := CASE v_t.action
        WHEN 'answer_clarification' THEN '{"answer": "Hijacked"}'::jsonb
        ELSE '{}'::jsonb
      END;

      BEGIN
        PERFORM pg_temp.act_as(v_cust2);
        PERFORM api.order_command(v_o.order_id, v_t.action, v_o.current_version, gen_random_uuid(), v_payload);
        PERFORM pg_temp.reset_actor();
        v_u_fail := v_u_fail + 1;
      EXCEPTION WHEN OTHERS THEN
        v_code := SQLSTATE;
        v_err := SQLERRM;
        PERFORM pg_temp.reset_actor();
        IF NOT (v_code = 'PT404' AND v_err = 'not_found') THEN
          v_u_fail := v_u_fail + 1;
          RAISE NOTICE 'customer2 on (%, %) expected PT404/not_found, got %/%', v_t.from_state, v_t.action, v_code, v_err;
        END IF;
      END;

      RAISE EXCEPTION '__cross_done__';
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_temp.reset_actor();
      IF SQLERRM <> '__cross_done__' THEN RAISE; END IF;
    END;
  END LOOP;

  INSERT INTO pg_temp.cross_owner_results VALUES
    ('courier2',  v_c_chk, v_c_fail),
    ('customer2', v_u_chk, v_u_fail);
END $$;

SELECT is(
  (SELECT checked || ':' || failures FROM pg_temp.cross_owner_results WHERE kind = 'courier2'),
  '25:0',
  'B3: courier2 gets PT404 not_found on all 25 courier actions against courier1 active/offered order'
);

SELECT is(
  (SELECT checked || ':' || failures FROM pg_temp.cross_owner_results WHERE kind = 'customer2'),
  '11:0',
  'B3: customer2 gets PT404 not_found on all 11 customer actions against customer1 order'
);

-- Full negative matrix driven by pg_temp.expected_transitions (NOT app.order_transitions).
-- Strict error distinction: visible callers MUST get PT403 transition_not_allowed; invisible callers MUST get PT404 not_found.
CREATE TEMP TABLE pg_temp.matrix_results (
  state text,
  disallowed_checked int,
  disallowed_failures int,
  mutations_leaked int
);

DO $$
DECLARE
  v_states  text[] := ARRAY[
    'submitted','in_review','approved','offered','accepted',
    'at_source','price_pending','purchased','on_the_way','arrived',
    'delivered','cancelled','unavailable','refused','failed'
  ];
  v_actions text[] := ARRAY[
    'start_review','approve','mark_unavailable','offer','accept_offer',
    'decline_offer','expire_offer','arrive_at_source','reassign','enter_price',
    'mark_purchased','start_delivery','arrive_at_customer','mark_delivered',
    'mark_refused','mark_failed','cancel','ask_clarification',
    'answer_clarification','approve_price','auto_approve','give_up','reject_price'
  ];
  v_roles   text[] := ARRAY['customer','admin','courier','partner_manager'];
  v_s       text;
  v_a       text;
  v_r       text;
  v_uid     uuid;
  v_o       record;
  v_ev_pre  int;
  v_ob_pre  int;
  v_checked int;
  v_bad     int;
  v_mut     int;
  v_err     text;
  v_code    text;
  v_can_see boolean;
  v_exp_code text;
  v_exp_err  text;
  v_cour_id uuid := '30000000-0000-4000-8000-000000000021';
BEGIN
  FOREACH v_s IN ARRAY v_states LOOP
    v_checked := 0;
    v_bad := 0;
    v_mut := 0;

    BEGIN
      SELECT * INTO v_o FROM pg_temp.make_order_in_state(v_s, v_cour_id);

      FOREACH v_a IN ARRAY v_actions LOOP
        FOREACH v_r IN ARRAY v_roles LOOP
          -- Skip cells allowed in literal expected_transitions
          IF EXISTS (
            SELECT 1 FROM pg_temp.expected_transitions t
            WHERE t.from_state = v_s AND t.action = v_a AND t.actor_role = v_r
          ) THEN
            CONTINUE;
          END IF;

          v_checked := v_checked + 1;
          v_uid := CASE v_r
            WHEN 'customer'        THEN '30000000-0000-4000-8000-000000000011'::uuid
            WHEN 'admin'           THEN '30000000-0000-4000-8000-000000000001'::uuid
            WHEN 'courier'         THEN v_cour_id
            WHEN 'partner_manager' THEN '30000000-0000-4000-8000-000000000031'::uuid
          END;

          -- Caller can see the order iff: admin, owning customer, or assigned/offered courier in active state
          v_can_see := CASE v_r
            WHEN 'admin'    THEN true
            WHEN 'customer' THEN true
            WHEN 'courier'  THEN v_s IN ('offered','accepted','at_source','price_pending','purchased','on_the_way','arrived')
            ELSE false
          END;

          IF v_can_see THEN
            v_exp_code := 'PT403';
            v_exp_err  := 'transition_not_allowed';
          ELSE
            v_exp_code := 'PT404';
            v_exp_err  := 'not_found';
          END IF;

          SELECT count(*)::int INTO v_ev_pre FROM app.order_events WHERE order_id = v_o.order_id;
          SELECT count(*)::int INTO v_ob_pre FROM app.outbox WHERE order_id = v_o.order_id;

          BEGIN
            PERFORM pg_temp.act_as(v_uid);
            PERFORM api.order_command(v_o.order_id, v_a, v_o.current_version, gen_random_uuid(), '{}'::jsonb);
            PERFORM pg_temp.reset_actor();
            v_bad := v_bad + 1;
          EXCEPTION WHEN OTHERS THEN
            v_code := SQLSTATE;
            v_err := SQLERRM;
            PERFORM pg_temp.reset_actor();
            IF NOT (v_code = v_exp_code AND v_err = v_exp_err) THEN
              v_bad := v_bad + 1;
              RAISE NOTICE 'Cell (%, %, %) expected %/%, got %/%', v_s, v_a, v_r, v_exp_code, v_exp_err, v_code, v_err;
            END IF;
          END;

          IF (SELECT state FROM app.orders WHERE id = v_o.order_id) <> v_s
             OR (SELECT version FROM app.orders WHERE id = v_o.order_id) <> v_o.current_version
             OR (SELECT count(*)::int FROM app.order_events WHERE order_id = v_o.order_id) <> v_ev_pre
             OR (SELECT count(*)::int FROM app.outbox WHERE order_id = v_o.order_id) <> v_ob_pre
          THEN
            v_mut := v_mut + 1;
          END IF;
        END LOOP;
      END LOOP;

      RAISE EXCEPTION '__state_done__';
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_temp.reset_actor();
      IF SQLERRM <> '__state_done__' THEN
        RAISE;
      END IF;
    END;

    INSERT INTO pg_temp.matrix_results VALUES (v_s, v_checked, v_bad, v_mut);
  END LOOP;
END $$;

-- 15 states x 3 assertions = 45 assertions + 8 above + 2 summary = 55 total assertions
SELECT ok(disallowed_checked > 0, format('state %s tested %s disallowed cells', state, disallowed_checked))
FROM pg_temp.matrix_results ORDER BY state;

SELECT is(disallowed_failures, 0, format('state %s: every disallowed (action, role) returns exact transition_not_allowed or not_found', state))
FROM pg_temp.matrix_results ORDER BY state;

SELECT is(mutations_leaked, 0, format('state %s: disallowed calls mutate nothing (state, version, events, outbox)', state))
FROM pg_temp.matrix_results ORDER BY state;

SELECT is(
  (SELECT sum(disallowed_checked)::int FROM pg_temp.matrix_results),
  1337,
  'full matrix checked all 1337 disallowed cells (15 states x 23 actions x 4 roles minus 43 allowed)'
);

SELECT is(
  (SELECT sum(disallowed_failures + mutations_leaked)::int FROM pg_temp.matrix_results),
  0,
  'zero matrix failures or leaked mutations across all 15 states'
);

SELECT * FROM finish();
ROLLBACK;
