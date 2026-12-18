BEGIN;
SELECT plan(57);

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
GRANT ALL ON TABLE pg_temp.ctx TO authenticated;

-- Setup orders via real api commands:
-- Order A for Customer 1 (with request attachment), Order B for Customer 2 (older created_at tested later)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
DO $$
DECLARE
  v_key uuid := gen_random_uuid();
  v_oid uuid := extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000011'::uuid, v_key::text);
  v_r   jsonb;
BEGIN
  v_r := api.create_order(
    v_key,
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'Customer A order',
    10000,
    'cash',
    NULL, NULL, NULL,
    ARRAY['orders/' || v_oid::text || '/cust_a_photo.jpg']::text[],
    NULL
  );
  INSERT INTO pg_temp.ctx VALUES ('oa', v_r->>'id');
END $$;
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000012');
DO $$
DECLARE
  v_key uuid := gen_random_uuid();
  v_oid uuid := extensions.uuid_generate_v5('30000000-0000-4000-8000-000000000012'::uuid, v_key::text);
  v_r   jsonb;
BEGIN
  v_r := api.create_order(
    v_key,
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000003',
    'Customer B order',
    9000,
    'cash',
    NULL, NULL, NULL,
    ARRAY['orders/' || v_oid::text || '/cust_b_photo.jpg']::text[],
    NULL
  );
  INSERT INTO pg_temp.ctx VALUES ('ob', v_r->>'id');
END $$;
SELECT pg_temp.reset_actor();

-- Make Order B slightly older to test admin_order_queue longest-wait-first ordering
UPDATE app.orders SET created_at = now() - interval '10 minutes' WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'ob');

-- === RLS TESTS ===

-- 1. Customer A cannot see Customer B's order, address, or attachments
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT count(*)::int FROM api.my_orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'ob')),
  0,
  'customer A cannot see customer B order via api.my_orders'
);
SELECT is(
  (SELECT count(*)::int FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'ob')),
  0,
  'customer A cannot see customer B order via app.orders RLS'
);
SELECT is(
  (SELECT count(*)::int FROM app.addresses WHERE id = '40000000-0000-4000-8000-000000000003'),
  0,
  'customer A cannot see customer B address via app.addresses RLS'
);
SELECT is(
  (SELECT count(*)::int FROM app.order_attachments WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'ob')),
  0,
  'customer A cannot see customer B attachments via app.order_attachments RLS'
);
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'ob'), 'cancel', 1, gen_random_uuid(), '{}'::jsonb)$$,
  'PT404', 'not_found',
  'customer A calling order_command on customer B order gets not_found'
);

-- 2. Customer cannot INSERT, UPDATE, or DELETE any app table, or change their role
SELECT throws_ok(
  $$UPDATE app.profiles SET role = 'admin' WHERE id = '30000000-0000-4000-8000-000000000011'$$,
  '42501', NULL,
  'customer cannot update own role in app.profiles'
);
SELECT throws_ok(
  $$INSERT INTO app.cities (name, slug) VALUES ('Hack', 'hack')$$,
  '42501', NULL,
  'customer cannot insert into app.cities'
);
SELECT throws_ok(
  $$UPDATE app.orders SET state = 'delivered' WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')$$,
  '42501', NULL,
  'customer cannot update app.orders directly'
);
SELECT throws_ok(
  $$DELETE FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')$$,
  '42501', NULL,
  'customer cannot delete from app.orders directly'
);
SELECT throws_ok(
  $$DELETE FROM app.addresses WHERE id = '40000000-0000-4000-8000-000000000001'$$,
  '42501', NULL,
  'customer cannot delete from app.addresses directly'
);
SELECT throws_ok(
  $$SELECT count(*) FROM app.outbox$$,
  '42501', NULL,
  'customer cannot read app.outbox'
);
SELECT throws_ok(
  $$SELECT count(*) FROM app.idempotency_keys$$,
  '42501', NULL,
  'customer cannot read app.idempotency_keys'
);
SELECT pg_temp.reset_actor();

-- Verify across EVERY table in app: authenticated has ZERO INSERT, UPDATE, DELETE privileges
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relkind = 'r'
      AND (
        has_table_privilege('authenticated', c.oid, 'INSERT')
        OR has_table_privilege('authenticated', c.oid, 'UPDATE')
        OR has_table_privilege('authenticated', c.oid, 'DELETE')
      )
  ),
  0,
  'authenticated has zero INSERT/UPDATE/DELETE privileges on any app table'
);

-- 3. anon can do nothing
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT count(*) FROM api.my_orders$$, '42501', NULL, 'anon cannot read api.my_orders');
SELECT throws_ok($$SELECT count(*) FROM app.orders$$, '42501', NULL, 'anon cannot read app.orders');
SELECT throws_ok($$SELECT api.start_shift()$$, '42501', NULL, 'anon cannot execute api.start_shift');
RESET ROLE;

-- 4. Partner manager sees ONLY own partner's couriers
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000031');
SELECT is(
  (SELECT array_agg(courier_id ORDER BY courier_id) FROM api.partner_couriers),
  ARRAY['30000000-0000-4000-8000-000000000021'::uuid, '30000000-0000-4000-8000-000000000023'::uuid],
  'partner manager 1 sees only partner Alpha couriers in api.partner_couriers'
);
SELECT is(
  (SELECT count(*)::int FROM app.couriers WHERE partner_id = '20000000-0000-4000-8000-000000000002'),
  0,
  'partner manager 1 cannot see partner Beta couriers in app.couriers'
);
SELECT is(
  (SELECT count(*)::int FROM app.orders),
  0,
  'partner manager cannot see customer orders'
);
SELECT pg_temp.reset_actor();

-- 5. Admin order queue: longest wait first (Order B is 10min older than Order A)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (SELECT (array_agg(id))[1] FROM api.admin_order_queue),
  (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'ob'),
  'api.admin_order_queue orders longest-wait-first (oldest created_at first)'
);
SELECT is(
  (SELECT allowed_actions FROM api.admin_order_queue WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  ARRAY['cancel', 'start_review']::text[],
  'admin_order_queue computes allowed_actions accurately for submitted'
);
SELECT pg_temp.reset_actor();

-- 6. Courier sees 0 unassigned orders
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is((SELECT count(*)::int FROM app.orders), 0, 'courier sees 0 orders when none offered or assigned');
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, 'courier 1 starts shift for phone visibility walkthrough');
SELECT pg_temp.reset_actor();

-- === PHONE & ADDRESS VISIBILITY IN EVERY SINGLE STATE (item 11) ===
-- Walk Order A through submitted -> in_review -> approved -> offered -> accepted -> at_source -> price_pending -> purchased -> on_the_way -> arrived -> delivered,
-- plus test the other 4 terminal states (cancelled, unavailable, refused, failed).

-- State: submitted (v1)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT courier_name IS NULL AND courier_phone IS NULL FROM api.my_orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  true,
  'visibility[submitted]: customer sees NULL courier name/phone'
);
SELECT pg_temp.reset_actor();

-- State: in_review (v2) + check allowed_actions flag reactivity (needs_clarification)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is((api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa'), 'start_review', 1, gen_random_uuid(), '{}'::jsonb))->>'state', 'in_review', 'move oa to in_review');
SELECT is((api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa'), 'ask_clarification', 2, gen_random_uuid(), '{"question":"Size?"}'::jsonb))->>'needs_clarification', 'true', 'ask clarification');
SELECT is(
  (SELECT 'approve' = ANY(allowed_actions) FROM api.admin_order_queue WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  false,
  'allowed_actions removes approve while needs_clarification is true'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT (courier_name IS NULL AND courier_phone IS NULL) AND ('answer_clarification' = ANY(allowed_actions)) FROM api.my_orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  true,
  'visibility[in_review]: customer sees NULL courier phone and answer_clarification in allowed_actions'
);
SELECT is((api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa'), 'answer_clarification', 3, gen_random_uuid(), '{"answer":"Medium"}'::jsonb))->>'needs_clarification', 'false', 'answer clarification');
SELECT pg_temp.reset_actor();

-- State: approved (v5)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is((api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa'), 'approve', 4, gen_random_uuid(), '{}'::jsonb))->>'state', 'approved', 'move oa to approved');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT courier_name IS NULL AND courier_phone IS NULL FROM api.my_orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  true,
  'visibility[approved]: customer sees NULL courier name/phone'
);
SELECT pg_temp.reset_actor();

-- State: offered (v6)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is((api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa'), 'offer', 5, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb))->>'state', 'offered', 'move oa to offered');
SELECT pg_temp.reset_actor();

-- Customer still does NOT see courier name/phone during offered, nor offered courier's id in order_events (S3)!
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT courier_name IS NULL AND courier_phone IS NULL FROM api.my_orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  true,
  'visibility[offered]: customer sees NULL courier name/phone'
);
SELECT is(
  (
    SELECT count(*)::int
    FROM app.order_events
    WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')
      AND (
        actor_id = '30000000-0000-4000-8000-000000000021'::uuid
        OR payload::text LIKE '%30000000-0000-4000-8000-000000000021%'
      )
  ),
  0,
  'S3: customer cannot see offered courier id in app.order_events before accepted'
);
SELECT pg_temp.reset_actor();

-- S8: api.courier_current_offer drops hardcoded NULL customer_phone column
SELECT hasnt_column(
  'api', 'courier_current_offer', 'customer_phone',
  'S8: api.courier_current_offer does not expose hardcoded NULL customer_phone column'
);

-- Courier 1 sees offer in api.courier_current_offer with zone and street, NO phone/address/events/attachments on app tables (S3)!
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (SELECT zone_name || '|' || address_street FROM api.courier_current_offer WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  'Dev Central Zone|Dev Main St 10',
  'visibility[offered]: courier_current_offer exposes zone and street'
);
SELECT is(
  (SELECT count(*)::int FROM app.profiles WHERE id = '30000000-0000-4000-8000-000000000011'),
  0,
  'visibility[offered]: courier cannot read customer profile/phone directly via app.profiles RLS'
);
SELECT is(
  (SELECT count(*)::int FROM app.addresses WHERE id = '40000000-0000-4000-8000-000000000001'),
  0,
  'S3: courier with only an offered order sees 0 rows in app.addresses'
);
SELECT is(
  (SELECT count(*)::int FROM app.order_events WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  0,
  'S3: courier with only an offered order sees 0 rows in app.order_events'
);
SELECT is(
  (SELECT count(*)::int FROM app.order_attachments WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  0,
  'S3: courier with only an offered order sees 0 rows in app.order_attachments'
);
SELECT is(
  (SELECT count(*)::int FROM api.courier_current_order),
  0,
  'visibility[offered]: api.courier_current_order has 0 rows while offered'
);
-- S7: allowed_actions includes accept_offer while unexpired, leaves it out once expired
SELECT is(
  (SELECT 'accept_offer' = ANY(allowed_actions) FROM api.courier_current_offer WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  true,
  'S7: allowed_actions includes accept_offer while offer is unexpired'
);
SELECT pg_temp.reset_actor();

UPDATE app.dispatch_offers
SET expires_at = now() - interval '1 second'
WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa') AND status = 'pending';

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (SELECT allowed_actions FROM api.courier_current_offer WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  ARRAY['decline_offer']::text[],
  'S7: allowed_actions leaves out accept_offer once offer has expired'
);
SELECT pg_temp.reset_actor();

UPDATE app.dispatch_offers
SET expires_at = now() + interval '45 seconds'
WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa') AND status = 'pending';

-- Courier 2 (not offered) still sees 0 orders!
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT is((SELECT count(*)::int FROM app.orders), 0, 'other courier cannot see courier 1 offered order');
SELECT pg_temp.reset_actor();

-- Helper block to verify visibility across ALL 6 active states (accepted, at_source, price_pending, purchased, on_the_way, arrived) and delivered!
CREATE TEMP TABLE pg_temp.vis_active (state text, cust_ok bool, cour_ok bool);
DO $$
DECLARE
  v_oa      uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa');
  v_cust_ok bool;
  v_cour_ok bool;
  v_ver     int := 6;
  v_step    record;
BEGIN
  FOR v_step IN
    SELECT * FROM (VALUES
      ('accept_offer',       '{}'::jsonb,                                        'accepted'),
      ('arrive_at_source',   '{}'::jsonb,                                        'at_source'),
      ('enter_price',        '{"quoted_price_piastres":9000}'::jsonb,            'price_pending'),
      ('approve_price',      '{"by":"phone"}'::jsonb,                            'price_pending'),
      ('mark_purchased',     jsonb_build_object('receipt_attachment_path', 'orders/' || v_oa::text || '/v.jpg'), 'purchased'),
      ('start_delivery',     '{}'::jsonb,                                        'on_the_way'),
      ('arrive_at_customer', '{}'::jsonb,                                        'arrived')
    ) AS s(act, payload, expected_state)
  LOOP
    PERFORM pg_temp.act_as('30000000-0000-4000-8000-000000000021');
    PERFORM api.order_command(v_oa, v_step.act, v_ver, gen_random_uuid(), v_step.payload);
    v_ver := v_ver + 1;

    SELECT (
      customer_phone = '+201000000011'
      AND address_street = 'Dev Main St 10'
      AND address_landmark = 'Near Dev Square'
      AND address_point IS NOT NULL
      AND zone_name = 'Dev Central Zone'
    ) INTO v_cour_ok
    FROM api.courier_current_order WHERE id = v_oa;
    PERFORM pg_temp.reset_actor();

    PERFORM pg_temp.act_as('30000000-0000-4000-8000-000000000011');
    SELECT (
      courier_name = 'Dev Courier 1'
      AND courier_phone = '+201000000021'
    ) INTO v_cust_ok
    FROM api.my_orders WHERE id = v_oa;
    PERFORM pg_temp.reset_actor();

    -- The recorded price agreement keeps price_pending; that state is checked once.
    INSERT INTO pg_temp.vis_active
    SELECT v_step.expected_state, COALESCE(v_cust_ok, false), COALESCE(v_cour_ok, false)
    WHERE NOT EXISTS (SELECT 1 FROM pg_temp.vis_active va WHERE va.state = v_step.expected_state);
  END LOOP;
END $$;

SELECT is(
  cust_ok AND cour_ok,
  true,
  format('visibility[%s]: customer sees courier name/phone AND courier sees full customer phone+address', state)
)
FROM pg_temp.vis_active
ORDER BY array_position(ARRAY['accepted','at_source','price_pending','purchased','on_the_way','arrived'], state);

-- Deliver Order A (v13 -> v14) and verify visibility[delivered]: BOTH hidden!
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa'), 'mark_delivered', 13, gen_random_uuid(), '{"collected_piastres":10500}'::jsonb))->>'state',
  'delivered',
  'move oa to delivered'
);
SELECT is(
  (SELECT count(*)::int FROM api.courier_current_order) + (SELECT count(*)::int FROM api.courier_current_offer) + (SELECT count(*)::int FROM app.profiles WHERE id = '30000000-0000-4000-8000-000000000011'),
  0,
  'visibility[delivered]: courier sees no active order/offer and loses access to customer phone'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (SELECT courier_name IS NULL AND courier_phone IS NULL FROM api.my_orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'oa')),
  true,
  'visibility[delivered]: customer sees NULL courier name/phone after terminal state'
);
SELECT pg_temp.reset_actor();

-- Test the remaining 4 terminal states (cancelled, unavailable, refused, failed) hide phones on BOTH sides
CREATE TEMP TABLE pg_temp.vis_term (term_state text, both_hidden bool);
DO $$
DECLARE
  v_city  uuid := '10000000-0000-4000-8000-000000000001';
  v_addr  uuid := '40000000-0000-4000-8000-000000000001';
  v_cust  uuid := '30000000-0000-4000-8000-000000000011';
  v_admin uuid := '30000000-0000-4000-8000-000000000001';
  v_cour  uuid := '30000000-0000-4000-8000-000000000021';
  v_oid   uuid;
  v_t     text;
  v_cust_hidden bool;
  v_cour_hidden bool;
BEGIN
  FOREACH v_t IN ARRAY ARRAY['cancelled','unavailable','refused','failed'] LOOP
    PERFORM pg_temp.act_as(v_cust);
    v_oid := ((api.create_order(gen_random_uuid(), v_city, v_addr, 'Term ' || v_t, 8000, 'cash'))->>'id')::uuid;
    PERFORM pg_temp.reset_actor();

    PERFORM pg_temp.act_as(v_admin);
    PERFORM api.order_command(v_oid, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
    PERFORM api.order_command(v_oid, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
    PERFORM api.order_command(v_oid, 'offer', 3, gen_random_uuid(), jsonb_build_object('courier_id', v_cour));
    PERFORM pg_temp.reset_actor();

    PERFORM pg_temp.act_as(v_cour);
    PERFORM api.order_command(v_oid, 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
    PERFORM api.order_command(v_oid, 'arrive_at_source', 5, gen_random_uuid(), '{}'::jsonb);
    PERFORM pg_temp.reset_actor();

    IF v_t = 'cancelled' THEN
      PERFORM pg_temp.act_as(v_cust);
      PERFORM api.order_command(v_oid, 'cancel', 6, gen_random_uuid(), '{}'::jsonb);
      PERFORM pg_temp.reset_actor();
    ELSIF v_t = 'unavailable' THEN
      PERFORM pg_temp.act_as(v_admin);
      PERFORM api.order_command(v_oid, 'mark_unavailable', 6, gen_random_uuid(), '{"reason":"sold out"}'::jsonb);
      PERFORM pg_temp.reset_actor();
    ELSE
      PERFORM pg_temp.act_as(v_cour);
      PERFORM api.order_command(v_oid, 'enter_price', 6, gen_random_uuid(), '{"quoted_price_piastres":7000}'::jsonb);
      PERFORM api.order_command(v_oid, 'approve_price', 7, gen_random_uuid(), '{"by":"phone"}'::jsonb);
      PERFORM api.order_command(v_oid, 'mark_purchased', 8, gen_random_uuid(), jsonb_build_object('receipt_attachment_path', 'orders/' || v_oid::text || '/t.jpg'));
      PERFORM api.order_command(v_oid, 'start_delivery', 9, gen_random_uuid(), '{}'::jsonb);
      PERFORM pg_temp.reset_actor();

      IF v_t = 'failed' THEN
        PERFORM pg_temp.act_as(v_admin);
        PERFORM api.order_command(v_oid, 'mark_failed', 10, gen_random_uuid(), '{"reason":"no answer"}'::jsonb);
        PERFORM pg_temp.reset_actor();
      ELSE
        PERFORM pg_temp.act_as(v_cour);
        PERFORM api.order_command(v_oid, 'arrive_at_customer', 10, gen_random_uuid(), '{}'::jsonb);
        PERFORM pg_temp.reset_actor();
        PERFORM pg_temp.act_as(v_admin);
        PERFORM api.order_command(v_oid, 'mark_refused', 11, gen_random_uuid(), '{"reason":"refused"}'::jsonb);
        PERFORM pg_temp.reset_actor();
      END IF;
    END IF;

    PERFORM pg_temp.act_as(v_cust);
    SELECT (courier_name IS NULL AND courier_phone IS NULL) INTO v_cust_hidden
    FROM api.my_orders WHERE id = v_oid;
    PERFORM pg_temp.reset_actor();

    PERFORM pg_temp.act_as(v_cour);
    SELECT (
      (SELECT count(*) FROM api.courier_current_order WHERE id = v_oid) = 0
      AND (SELECT count(*) FROM api.courier_current_offer WHERE id = v_oid) = 0
      AND (SELECT count(*) FROM app.profiles WHERE id = v_cust) = 0
    ) INTO v_cour_hidden;
    PERFORM pg_temp.reset_actor();

    INSERT INTO pg_temp.vis_term VALUES (v_t, COALESCE(v_cust_hidden, false) AND COALESCE(v_cour_hidden, false));
  END LOOP;
END $$;

SELECT is(both_hidden, true, format('visibility[%s]: phones hidden for both customer and courier in terminal state', term_state))
FROM pg_temp.vis_term ORDER BY term_state;

SELECT * FROM finish();
ROLLBACK;
