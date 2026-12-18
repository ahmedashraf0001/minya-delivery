BEGIN;
SELECT plan(11);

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

-- An order offered to courier 1 and accepted.
DO $$
DECLARE
  v_city  uuid := '10000000-0000-4000-8000-000000000001';
  v_addr  uuid := '40000000-0000-4000-8000-000000000001';
  v_cust  uuid := '30000000-0000-4000-8000-000000000011';
  v_admin uuid := '30000000-0000-4000-8000-000000000001';
  v_cour  uuid := '30000000-0000-4000-8000-000000000021';
  v_oid   uuid;
BEGIN
  PERFORM pg_temp.act_as(v_cour);
  PERFORM api.start_shift();
  PERFORM pg_temp.reset_actor();
  PERFORM pg_temp.act_as(v_cust);
  v_oid := ((api.create_order(gen_random_uuid(), v_city, v_addr, 'Receipt test', 8000, 'cash'))->>'id')::uuid;
  PERFORM pg_temp.reset_actor();
  PERFORM pg_temp.act_as(v_admin);
  PERFORM api.order_command(v_oid, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_oid, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_oid, 'offer', 3, gen_random_uuid(), jsonb_build_object('courier_id', v_cour));
  PERFORM pg_temp.reset_actor();
  PERFORM pg_temp.act_as(v_cour);
  PERFORM api.order_command(v_oid, 'accept_offer', 4, gen_random_uuid(), '{}'::jsonb);
  PERFORM pg_temp.reset_actor();
  INSERT INTO pg_temp.ctx VALUES ('oid', v_oid::text);
END;
$$;

-- 1. Before the shop: refused.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  format('SELECT api.prepare_courier_upload(%L::uuid)', (SELECT v FROM pg_temp.ctx WHERE k = 'oid')),
  'PT403', NULL,
  'no photo slot while the courier is still on the way to the shop'
);
SELECT api.order_command((SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid, 'arrive_at_source', 5, gen_random_uuid(), '{}'::jsonb);

-- 2. At the shop: the order id comes back.
SELECT is(
  api.prepare_courier_upload((SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid)->>'order_id',
  (SELECT v FROM pg_temp.ctx WHERE k = 'oid'),
  'the assigned courier at the shop gets a slot for this order'
);
SELECT pg_temp.reset_actor();

-- 3. Another courier: looks missing.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT throws_ok(
  format('SELECT api.prepare_courier_upload(%L::uuid)', (SELECT v FROM pg_temp.ctx WHERE k = 'oid')),
  'PT404', NULL,
  'another courier cannot upload to this order'
);
SELECT pg_temp.reset_actor();

-- 4. The customer: not a courier.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  format('SELECT api.prepare_courier_upload(%L::uuid)', (SELECT v FROM pg_temp.ctx WHERE k = 'oid')),
  'PT403', NULL,
  'a customer cannot use the courier upload'
);
SELECT pg_temp.reset_actor();

-- 5. Unknown order.
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.prepare_courier_upload('99999999-0000-4000-8000-000000000000'::uuid)$$,
  'PT404', NULL,
  'unknown order looks missing'
);

-- 6. After the price: still at the shop, so still a slot (price_pending when over budget, else at_source).
SELECT api.order_command((SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid, 'enter_price', 6, gen_random_uuid(), '{"quoted_price_piastres":9000}'::jsonb);
SELECT is(
  (SELECT state FROM app.orders WHERE id = (SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid),
  'price_pending',
  'a price over the 80 EGP budget waits for the customer'
);
SELECT lives_ok(
  format('SELECT api.prepare_courier_upload(%L::uuid)', (SELECT v FROM pg_temp.ctx WHERE k = 'oid')),
  'price_pending still gets a slot'
);

-- 7. Ten slots handed out (used or not) is the cap.
SELECT api.prepare_courier_upload((SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid) FROM generate_series(1, 8);
SELECT throws_ok(
  format('SELECT api.prepare_courier_upload(%L::uuid)', (SELECT v FROM pg_temp.ctx WHERE k = 'oid')),
  'PT429', NULL,
  'the eleventh slot for one order is refused'
);

-- 8. The receipt path under this order lets the purchase through once the price fits the budget.
SELECT api.order_command((SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid, 'enter_price', 7, gen_random_uuid(), '{"quoted_price_piastres":7000}'::jsonb);
SELECT api.order_command((SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid, 'approve_price', 8, gen_random_uuid(), '{"by":"phone"}'::jsonb);
SELECT is(
  (api.order_command(
    (SELECT v FROM pg_temp.ctx WHERE k = 'oid')::uuid, 'mark_purchased', 9, gen_random_uuid(),
    jsonb_build_object('receipt_attachment_path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'oid') || '/r.jpg')
  ))->>'state',
  'purchased',
  'mark_purchased accepts the receipt under this order'
);

-- 9. After the purchase: no more slots.
SELECT throws_ok(
  format('SELECT api.prepare_courier_upload(%L::uuid)', (SELECT v FROM pg_temp.ctx WHERE k = 'oid')),
  'PT403', NULL,
  'no photo slot after the purchase'
);
SELECT pg_temp.reset_actor();

-- 10. anon cannot call it.
SELECT ok(
  NOT has_function_privilege('anon', 'api.prepare_courier_upload(uuid)', 'EXECUTE'),
  'anon has no execute on api.prepare_courier_upload'
);

SELECT * FROM finish();
ROLLBACK;
