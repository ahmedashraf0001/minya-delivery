BEGIN;
SELECT plan(91);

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

-- 1. Guard: unverified phone fails
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000013');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Milk', 5000, 'cash')$$,
  'PT422', 'guard_failed:phone_not_verified',
  '1: unverified customer cannot create_order'
);
SELECT pg_temp.reset_actor();

-- 2-8. create_order guards and S5 text/attachment validation
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002', 'Outside zone item', 5000, 'cash')$$,
  'PT422', 'guard_failed:outside_zone',
  '2: create_order rejects address outside any active zone'
);

SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Vodafone item', 5000, 'vodafone_cash')$$,
  'PT422', 'guard_failed:payment_method_disabled',
  '3: B1 create_order rejects vodafone_cash when seed enables cash only'
);

SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Instapay item', 5000, 'instapay')$$,
  'PT422', 'guard_failed:payment_method_disabled',
  '4: create_order rejects disabled payment method instapay'
);

SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Too expensive', 60000, 'cash')$$,
  'PT422', 'guard_failed:budget_exceeds_max',
  '5: create_order rejects budget above max_order_piastres'
);

SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Above first order max', 25000, 'cash')$$,
  'PT422', 'guard_failed:budget_exceeds_first_order_max',
  '6: create_order rejects budget above first_order_max_piastres on first order'
);

SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', repeat('x', 1001), 5000, 'cash')$$,
  'PT400', 'invalid_payload:request_text',
  '7: S5 create_order rejects request_text longer than 1000 chars'
);

SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Bad attach', 5000, 'cash', NULL, NULL, NULL, ARRAY['wrong/prefix.jpg']::text[])$$,
  'PT400', 'invalid_payload:request_attachment_paths',
  '8: S5 create_order rejects request_attachment_paths without orders/<order_id>/ prefix'
);

-- Create valid order o1 (first order -> effective max = 20000)
DO $$
DECLARE v_res jsonb;
BEGIN
  v_res := api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Groceries', 10000, 'cash');
  INSERT INTO pg_temp.ctx VALUES ('o1', v_res->>'id');
END $$;
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT state || ':' || version FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')),
  'submitted:1',
  '9: valid create_order succeeds with state submitted and version 1'
);

-- 10. S2: settings_snapshot stores effective_max_order_piastres, delivery_fee_piastres, offer_timeout_seconds
SELECT is(
  (
    SELECT (settings_snapshot->>'effective_max_order_piastres') || ':' ||
           (settings_snapshot->>'delivery_fee_piastres') || ':' ||
           (settings_snapshot->>'offer_timeout_seconds')
    FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')
  ),
  '20000:1500:45',
  '10: S2 settings_snapshot records effective_max_order_piastres (first order), delivery_fee_piastres, and offer_timeout_seconds'
);

-- 11-12. Unknown payload key & wrong top-level payload JSON type
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'start_review', 1, gen_random_uuid(), '{"bogus_key":123}'::jsonb)$$,
  'PT400', 'invalid_payload:bogus_key',
  '11: order_command rejects unknown payload key'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'start_review', 1, gen_random_uuid(), '[1,2,3]'::jsonb)$$,
  'PT400', 'invalid_payload:payload',
  '12: B3 order_command rejects non-object JSON payload'
);

-- 13. Move to in_review (v1 -> v2)
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'start_review', 1, gen_random_uuid(), '{}'::jsonb))->>'state',
  'in_review',
  '13: start_review transitions to in_review'
);

-- 14-17. Reason guards, wrong JSON type, S5 length limit
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_unavailable', 2, gen_random_uuid(), '{}'::jsonb)$$,
  'PT422', 'guard_failed:reason_required',
  '14: mark_unavailable fails when reason is missing'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_unavailable', 2, gen_random_uuid(), '{"reason":"   "}'::jsonb)$$,
  'PT422', 'guard_failed:reason_required',
  '15: mark_unavailable fails when reason is blank whitespace'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_unavailable', 2, gen_random_uuid(), '{"reason":123}'::jsonb)$$,
  'PT400', 'invalid_payload:reason',
  '16: B3 mark_unavailable rejects non-string JSON reason'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_unavailable', 2, gen_random_uuid(), jsonb_build_object('reason', repeat('r', 501)))$$,
  'PT400', 'invalid_payload:reason',
  '17: S5 mark_unavailable rejects reason longer than 500 chars'
);

-- 18-24. Clarification guards, wrong JSON types, S5 length limits
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'ask_clarification', 2, gen_random_uuid(), '{"question":42}'::jsonb)$$,
  'PT400', 'invalid_payload:question',
  '18: B3 ask_clarification rejects non-string JSON question'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'ask_clarification', 2, gen_random_uuid(), jsonb_build_object('question', repeat('q', 501)))$$,
  'PT400', 'invalid_payload:question',
  '19: S5 ask_clarification rejects question longer than 500 chars'
);

SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'ask_clarification', 2, gen_random_uuid(), '{"question":"Full fat or skimmed?"}'::jsonb))->>'needs_clarification',
  'true',
  '20: ask_clarification sets needs_clarification = true (v3)'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 3, gen_random_uuid(), '{}'::jsonb)$$,
  'PT422', 'guard_failed:clarification_open',
  '21: approve fails while clarification question is open'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'answer_clarification', 3, gen_random_uuid(), '{"answer":true}'::jsonb)$$,
  'PT400', 'invalid_payload:answer',
  '22: B3 answer_clarification rejects boolean JSON answer'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'answer_clarification', 3, gen_random_uuid(), jsonb_build_object('answer', repeat('a', 501)))$$,
  'PT400', 'invalid_payload:answer',
  '23: S5 answer_clarification rejects answer longer than 500 chars'
);

SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'answer_clarification', 3, gen_random_uuid(), '{"answer":"Full fat"}'::jsonb))->>'needs_clarification',
  'false',
  '24: answer_clarification clears needs_clarification (v4)'
);
SELECT pg_temp.reset_actor();

-- 25-33. S2 + B3 + S5 on approve: raise live settings to prove approve reads settings_snapshot, not live settings!
UPDATE app.settings
SET max_order_piastres = 90000, first_order_max_piastres = 80000, offer_timeout_seconds = 999
WHERE city_id = '10000000-0000-4000-8000-000000000001';

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{"budget_piastres":"10000"}'::jsonb)$$,
  'PT400', 'invalid_payload:budget_piastres',
  '25: B3 approve rejects string JSON budget_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{"budget_piastres":100.5}'::jsonb)$$,
  'PT400', 'invalid_payload:budget_piastres',
  '26: B3 approve rejects float JSON budget_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{"budget_piastres":true}'::jsonb)$$,
  'PT400', 'invalid_payload:budget_piastres',
  '27: B3 approve rejects boolean JSON budget_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{"budget_piastres":9999999999999999999999}'::jsonb)$$,
  'PT400', 'invalid_payload:budget_piastres',
  '28: B3/S5 approve rejects bigint-overflow budget_piastres as invalid_payload'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{"budget_piastres":20001}'::jsonb)$$,
  'PT422', 'guard_failed:above_order_limit',
  '29: S2 approve rejects budget above snapshot effective_max_order_piastres (20000) even after live settings raised'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{"delivery_fee_piastres":"1500"}'::jsonb)$$,
  'PT400', 'invalid_payload:delivery_fee_piastres',
  '30: B3 approve rejects string JSON delivery_fee_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{"delivery_fee_piastres":9223372036854775807}'::jsonb)$$,
  'PT400', 'invalid_payload:delivery_fee_piastres',
  '31: S5 approve bounds delivery_fee_piastres by order limit preventing bigint overflow'
);

SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve', 4, gen_random_uuid(), '{}'::jsonb))->>'state',
  'approved',
  '32: approve succeeds once clarification is answered (v5)'
);

-- 33-34. B3 wrong JSON types for courier_id in offer
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 5, gen_random_uuid(), '{"courier_id":123}'::jsonb)$$,
  'PT400', 'invalid_payload:courier_id',
  '33: B3 offer rejects numeric JSON courier_id'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 5, gen_random_uuid(), '{"courier_id":"not-a-uuid"}'::jsonb)$$,
  'PT400', 'invalid_payload:courier_id',
  '34: B3 offer rejects malformed UUID courier_id'
);

-- 35-41. Inactive courier, off shift, start_shift, offer using snapshot timeout (NOT live 999s)
SELECT pg_temp.reset_actor();
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000023');
SELECT throws_ok(
  $$SELECT api.start_shift()$$,
  'PT422', 'guard_failed:courier_inactive',
  '35: inactive courier cannot start_shift'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 5, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000023"}'::jsonb)$$,
  'PT422', 'guard_failed:courier_inactive',
  '36: offer fails for inactive courier'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 5, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb)$$,
  'PT422', 'guard_failed:courier_off_shift',
  '37: offer fails when courier is off shift'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, '38: active courier starts shift');
SELECT throws_ok(
  $$SELECT api.start_shift()$$,
  'PT422', 'guard_failed:shift_already_open',
  '39: courier cannot open a second concurrent shift'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 5, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb))->>'state',
  'offered',
  '40: offer succeeds when courier is active, on shift, and free (v6)'
);
SELECT pg_temp.reset_actor();

-- 41. S2: offer used snapshot offer_timeout_seconds (45s), NOT live settings (999s)
SELECT is(
  (
    SELECT (expires_at <= created_at + interval '60 seconds')
    FROM app.dispatch_offers
    WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1') AND status = 'pending'
  ),
  true,
  '41: S2 offer reads offer_timeout_seconds from settings_snapshot (45s), not live settings (999s)'
);

-- 42-43. Courier busy & end_shift refused while holding offered order
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE v_res jsonb; v_o2 uuid;
BEGIN
  v_res := api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Second order', 8000, 'cash', NULL, NULL, NULL, NULL, '30000000-0000-4000-8000-000000000011');
  v_o2 := (v_res->>'id')::uuid;
  INSERT INTO pg_temp.ctx VALUES ('o2', v_o2::text);
  PERFORM api.order_command(v_o2, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_o2, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
END $$;

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o2'), 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb)$$,
  'PT422', 'guard_failed:courier_busy',
  '42: offer fails when courier already holds an active/offered order'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.end_shift()$$,
  'PT422', 'guard_failed:active_order_held',
  '43: end_shift refused while courier holds an offered/active order'
);
SELECT pg_temp.reset_actor();

-- 44-47. Expired offer + B3 courier_id & offer status after expire_offers
UPDATE app.dispatch_offers
SET expires_at = now() - interval '1 second'
WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1') AND status = 'pending';

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'accept_offer', 6, gen_random_uuid(), '{}'::jsonb)$$,
  'PT422', 'guard_failed:offer_expired',
  '44: accept_offer fails when offer is expired'
);
SELECT pg_temp.reset_actor();

SET LOCAL ROLE service_role;
SELECT is(app.expire_offers(now()), 1, '45: app.expire_offers expires 1 overdue offer (v7)');
RESET ROLE;

SELECT is(
  (SELECT (state = 'approved') AND (courier_id IS NULL) FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')),
  true,
  '46: B3 after expire_offers, order is approved and courier_id is NULL'
);

SELECT is(
  (SELECT status FROM app.dispatch_offers WHERE order_id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1') ORDER BY created_at DESC LIMIT 1),
  'expired',
  '47: B3 after expire_offers, dispatch_offers.status is expired'
);

-- 48-50. B3 courier_id and offer status after decline_offer (v7 -> v8 offered -> v9 approved)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 7, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb))->>'state',
  'offered',
  '48: re-offer after expiry succeeds (v8)'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'decline_offer', 8, gen_random_uuid(), '{}'::jsonb))->>'state',
  'approved',
  '49: decline_offer returns order to approved (v9)'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (
    SELECT (o.courier_id IS NULL)
       AND (SELECT count(*)::int FROM app.dispatch_offers d WHERE d.order_id = o.id AND d.status = 'declined') = 1
       AND (SELECT count(*)::int FROM app.dispatch_offers d WHERE d.order_id = o.id AND d.status = 'pending') = 0
    FROM app.orders o
    WHERE o.id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')
  ),
  true,
  '50: B3 after decline_offer, courier_id is NULL and offer status is declined'
);

-- 51-53. B3 courier_id and offer status after cancel from offered (on o2)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o2'), 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb))->>'state',
  'offered',
  '51: offer o2 to courier 1 (v4)'
);
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o2'), 'cancel', 4, gen_random_uuid(), '{}'::jsonb))->>'state',
  'cancelled',
  '52: cancel offered o2 succeeds (v5)'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (
    SELECT (o.courier_id IS NULL) AND (d.status = 'cancelled')
    FROM app.orders o
    JOIN app.dispatch_offers d ON d.order_id = o.id
    WHERE o.id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o2')
    ORDER BY d.created_at DESC LIMIT 1
  ),
  true,
  '53: B3 after cancel from offered, courier_id is NULL and offer status is cancelled'
);

-- 54-59. Re-offer o1, accept, test reassign missing reason & B3 reassign clears courier_id (v9->v10->v11->v12->v13->v14)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'offer', 9, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb))->>'state',
  'offered',
  '54: offer o1 again (v10)'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'accept_offer', 10, gen_random_uuid(), '{}'::jsonb))->>'state',
  'accepted',
  '55: accept_offer succeeds (v11)'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'reassign', 11, gen_random_uuid(), '{}'::jsonb)$$,
  'PT422', 'guard_failed:reason_required',
  '56: reassign fails when reason is missing'
);

SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'reassign', 11, gen_random_uuid(), '{"reason":"courier bike broke"}'::jsonb))->>'state',
  'approved',
  '57: reassign succeeds with reason (v12)'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (
    SELECT (o.courier_id IS NULL)
       AND (SELECT count(*)::int FROM app.dispatch_offers d WHERE d.order_id = o.id AND d.status = 'accepted') = 1
       AND (SELECT count(*)::int FROM app.dispatch_offers d WHERE d.order_id = o.id AND d.status = 'pending') = 0
    FROM app.orders o
    WHERE o.id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')
  ),
  true,
  '58: B3 after reassign, order courier_id is NULL and prior offer status remains accepted (0 pending)'
);

-- Re-offer, accept, arrive_at_source (v12 -> v13 offered -> v14 accepted -> v15 at_source)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE v_o1 uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1');
BEGIN
  PERFORM api.order_command(v_o1, 'offer', 12, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000021"}'::jsonb);
END $$;
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
DO $$
DECLARE v_o1 uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1');
BEGIN
  PERFORM api.order_command(v_o1, 'accept_offer', 13, gen_random_uuid(), '{}'::jsonb);
END $$;
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'arrive_at_source', 14, gen_random_uuid(), '{}'::jsonb))->>'state',
  'at_source',
  '59: arrive_at_source succeeds (v15)'
);

-- 60-67. B3 wrong JSON types, S2 above_order_limit (live settings still 90000/80000!), S5 price_attachment_path rules
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(), '{"quoted_price_piastres":"15000"}'::jsonb)$$,
  'PT400', 'invalid_payload:quoted_price_piastres',
  '60: B3 enter_price rejects string quoted_price_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(), '{"quoted_price_piastres":150.25}'::jsonb)$$,
  'PT400', 'invalid_payload:quoted_price_piastres',
  '61: B3 enter_price rejects float quoted_price_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(), '{"quoted_price_piastres":20001}'::jsonb)$$,
  'PT422', 'guard_failed:above_order_limit',
  '62: S2 enter_price rejects quoted price above snapshot effective_max_order_piastres (20000) even when live settings raised'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(), '{"quoted_price_piastres":15000,"price_attachment_path":123}'::jsonb)$$,
  'PT400', 'invalid_payload:price_attachment_path',
  '63: B3 enter_price rejects non-string price_attachment_path'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(), '{"quoted_price_piastres":15000,"price_attachment_path":"wrong/p.jpg"}'::jsonb)$$,
  'PT400', 'invalid_payload:price_attachment_path',
  '64: S5 enter_price rejects price_attachment_path without orders/<order_id>/ prefix'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(), jsonb_build_object('quoted_price_piastres', 15000, 'price_attachment_path', 'orders/00000000-0000-4000-8000-000000000000/p.jpg'))$$,
  'PT400', 'invalid_payload:price_attachment_path',
  '65: S5 enter_price rejects price_attachment_path with another order_id'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(), jsonb_build_object('quoted_price_piastres', 15000, 'price_attachment_path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'o1') || '/' || repeat('p', 260)))$$,
  'PT400', 'invalid_payload:price_attachment_path',
  '66: S5 enter_price rejects price_attachment_path longer than 300 chars'
);

SELECT is(
  (api.order_command(
    (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 15, gen_random_uuid(),
    jsonb_build_object('quoted_price_piastres', 15000, 'price_attachment_path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'o1') || '/price1.jpg')
  ))->>'state',
  'price_pending',
  '67: enter_price succeeds with valid quoted price and orders/<id>/ path (v16)'
);

-- 68-76. B1: approve_price sets approved_price_piastres WITHOUT mutating budget_piastres; re-entering price clears it
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_purchased', 16, gen_random_uuid(), jsonb_build_object('receipt_attachment_path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'o1') || '/r1.jpg'))$$,
  'PT422', 'guard_failed:price_not_approved',
  '68: mark_purchased fails when quoted price exceeds budget without approval'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve_price', 16, gen_random_uuid(), '{}'::jsonb))->>'approved_price_piastres',
  '15000',
  '69: B1 approve_price sets approved_price_piastres = 15000 (v17)'
);
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT budget_piastres::text || ':' || approved_price_piastres::text FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1')),
  '10000:15000',
  '70: B1 approve_price NEVER overwrites budget_piastres (still 10000, approved_price_piastres 15000)'
);

-- Courier re-enters 12000 (still > original budget 10000, even though < old approved 15000!)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT is(
  ((api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'enter_price', 17, gen_random_uuid(), '{"quoted_price_piastres":12000}'::jsonb))->>'approved_price_piastres') IS NULL,
  true,
  '71: B1 enter_price clears approved_price_piastres to NULL (v18)'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_purchased', 18, gen_random_uuid(), jsonb_build_object('receipt_attachment_path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'o1') || '/r1.jpg'))$$,
  'PT422', 'guard_failed:price_not_approved',
  '72: B1 mark_purchased fails for 12000 after re-entry because budget is still 10000 and approved_price_piastres was cleared'
);
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'approve_price', 18, gen_random_uuid(), '{}'::jsonb))->>'approved_price_piastres',
  '12000',
  '73: B1 customer approves updated quoted price 12000 (v19)'
);
SELECT pg_temp.reset_actor();

-- 74-78. Receipt guard, S5 receipt path validation, B3 wrong JSON type, valid mark_purchased (amount_due = 12000 + 1500 = 13500)
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000021');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_purchased', 19, gen_random_uuid(), '{}'::jsonb)$$,
  'PT422', 'guard_failed:receipt_required',
  '74: mark_purchased fails without receipt photo'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_purchased', 19, gen_random_uuid(), '{"receipt_attachment_path":["bad"]}'::jsonb)$$,
  'PT400', 'invalid_payload:receipt_attachment_path',
  '75: B3 mark_purchased rejects array JSON receipt_attachment_path'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_purchased', 19, gen_random_uuid(), '{"receipt_attachment_path":"receipts/o1.jpg"}'::jsonb)$$,
  'PT400', 'invalid_payload:receipt_attachment_path',
  '76: S5 mark_purchased rejects receipt_attachment_path without orders/<order_id>/ prefix'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_purchased', 19, gen_random_uuid(), jsonb_build_object('receipt_attachment_path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'o1') || '/../escape.jpg'))$$,
  'PT400', 'invalid_payload:receipt_attachment_path',
  '77: S5 mark_purchased rejects path traversal in receipt_attachment_path'
);

SELECT is(
  (api.order_command(
    (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_purchased', 19, gen_random_uuid(),
    jsonb_build_object('receipt_attachment_path', 'orders/' || (SELECT v FROM pg_temp.ctx WHERE k = 'o1') || '/receipt.jpg')
  ))->>'amount_due_piastres',
  '13500',
  '78: mark_purchased with valid receipt path succeeds and sets amount_due = 13500 (v20)'
);

-- 79-85. Delivery + B3 collected below AND above due amount + wrong JSON types + end_shift
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'start_delivery', 20, gen_random_uuid(), '{}'::jsonb))->>'state',
  'on_the_way',
  '79: start_delivery succeeds (v21)'
);
SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'arrive_at_customer', 21, gen_random_uuid(), '{}'::jsonb))->>'state',
  'arrived',
  '80: arrive_at_customer succeeds (v22)'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_delivered', 22, gen_random_uuid(), '{"collected_piastres":"13500"}'::jsonb)$$,
  'PT400', 'invalid_payload:collected_piastres',
  '81: B3 mark_delivered rejects string JSON collected_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_delivered', 22, gen_random_uuid(), '{"collected_piastres":13000}'::jsonb)$$,
  'PT422', 'guard_failed:collected_amount_mismatch',
  '82: B3 mark_delivered fails when collected_piastres is BELOW amount_due_piastres'
);

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_delivered', 22, gen_random_uuid(), '{"collected_piastres":14000}'::jsonb)$$,
  'PT422', 'guard_failed:collected_amount_mismatch',
  '83: B3 mark_delivered fails when collected_piastres is ABOVE amount_due_piastres'
);

SELECT is(
  (api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o1'), 'mark_delivered', 22, gen_random_uuid(), '{"collected_piastres":13500}'::jsonb))->>'state',
  'delivered',
  '84: mark_delivered succeeds with exact collected_piastres = 13500 (v23)'
);

SELECT ok(((api.end_shift())->>'ended_at') IS NOT NULL, '85: end_shift succeeds once order is delivered');
SELECT pg_temp.reset_actor();

-- Restore live settings to seed defaults (50000 / 20000 / 45) before testing repeat-customer limits & prepaid guard
UPDATE app.settings
SET max_order_piastres = 50000, first_order_max_piastres = 20000, offer_timeout_seconds = 45
WHERE city_id = '10000000-0000-4000-8000-000000000001';

-- 86-88. Repeat customer (now has 1 delivered order): effective_max = 50000
SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
DO $$
DECLARE v_res jsonb;
BEGIN
  v_res := api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Repeat order 350 EGP', 35000, 'cash');
  INSERT INTO pg_temp.ctx VALUES ('o_rep', v_res->>'id');
END $$;
SELECT pg_temp.reset_actor();

SELECT is(
  (SELECT state || ':' || (settings_snapshot->>'effective_max_order_piastres') FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_rep')),
  'submitted:50000',
  '86: S2 repeat customer gets effective_max_order_piastres = 50000 in settings_snapshot'
);

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
SELECT throws_ok(
  $$SELECT api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Too high even after delivery', 50001, 'cash')$$,
  'PT422', 'guard_failed:budget_exceeds_max',
  '87: customer with delivered order still cannot exceed max_order_piastres'
);
SELECT pg_temp.reset_actor();

-- 88-91. B1: prepaid order (temporarily enable vodafone_cash inside test tx) -> unpaid raises payment_not_confirmed, confirmed raises prepaid_not_available
UPDATE app.settings
SET enabled_payment_methods = ARRAY['cash', 'vodafone_cash']::text[]
WHERE city_id = '10000000-0000-4000-8000-000000000001';

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000011');
DO $$
DECLARE v_res jsonb;
BEGIN
  v_res := api.create_order(gen_random_uuid(), '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Prepaid order', 12000, 'vodafone_cash');
  INSERT INTO pg_temp.ctx VALUES ('o_pre', v_res->>'id');
END $$;
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000022');
SELECT ok(((api.start_shift())->>'id') IS NOT NULL, '88: courier 2 starts shift');
SELECT pg_temp.reset_actor();

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE v_id uuid := (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_pre');
BEGIN
  PERFORM api.order_command(v_id, 'start_review', 1, gen_random_uuid(), '{}'::jsonb);
  PERFORM api.order_command(v_id, 'approve', 2, gen_random_uuid(), '{}'::jsonb);
END $$;

SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_pre'), 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000022"}'::jsonb)$$,
  'PT422', 'guard_failed:payment_not_confirmed',
  '89: B1 prepaid order cannot be offered while payment_state is unpaid (payment_not_confirmed)'
);
SELECT pg_temp.reset_actor();

UPDATE app.orders SET payment_state = 'confirmed' WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_pre');

SELECT pg_temp.act_as('30000000-0000-4000-8000-000000000001');
SELECT throws_ok(
  $$SELECT api.order_command((SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_pre'), 'offer', 3, gen_random_uuid(), '{"courier_id":"30000000-0000-4000-8000-000000000022"}'::jsonb)$$,
  'PT422', 'guard_failed:prepaid_not_available',
  '90: B1 confirmed prepaid order raises guard_failed:prepaid_not_available on offer'
);
SELECT pg_temp.reset_actor();

-- Confirm o_pre stayed approved (no partial mutation)
SELECT is(
  (SELECT state FROM app.orders WHERE id = (SELECT v::uuid FROM pg_temp.ctx WHERE k = 'o_pre')),
  'approved',
  '91: B1 prepaid_not_available leaves order in approved state'
);

SELECT * FROM finish();
ROLLBACK;
