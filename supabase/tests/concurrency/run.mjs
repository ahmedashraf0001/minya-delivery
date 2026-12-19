import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
if (!fs.existsSync(path.join(__dirname, 'node_modules', 'pg', 'package.json'))) {
  execSync('npm ci', { cwd: __dirname, stdio: 'inherit' });
}

const { default: pg } = await import('pg');

const DB_URL = process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:55322/postgres';

const CITY_ID = '10000000-0000-4000-8000-000000000001';
const ADDR1_ID = '40000000-0000-4000-8000-000000000001';
const ADMIN1_ID = '30000000-0000-4000-8000-000000000001';
const ADMIN2_ID = '30000000-0000-4000-8000-000000000002';
const CUST1_ID = '30000000-0000-4000-8000-000000000011';
const COUR1_ID = '30000000-0000-4000-8000-000000000021';
const COUR2_ID = '30000000-0000-4000-8000-000000000022';

const pool = new pg.Pool({ connectionString: DB_URL, max: 16 });

async function runAsAuthenticated(userId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true)",
      [JSON.stringify({ sub: userId, role: 'authenticated' })]
    );
    await client.query('SET LOCAL ROLE authenticated');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function runAsServiceRole(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE service_role');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function createApprovedOrder(label, tracker) {
  const r1 = await runAsAuthenticated(CUST1_ID, async (c) => {
    const { rows } = await c.query(
      'SELECT api.create_order($1,$2,$3,$4,$5,$6) AS res',
      [crypto.randomUUID(), CITY_ID, ADDR1_ID, label, 9000, 'cash']
    );
    return rows[0].res;
  });
  tracker.orderIds.push(r1.id);

  await runAsAuthenticated(ADMIN1_ID, async (c) => {
    await c.query(
      'SELECT api.order_command($1,$2,$3,$4,$5)',
      [r1.id, 'start_review', 1, crypto.randomUUID(), JSON.stringify({})]
    );
  });

  await runAsAuthenticated(ADMIN1_ID, async (c) => {
    await c.query(
      'SELECT api.order_command($1,$2,$3,$4,$5)',
      [r1.id, 'approve', 2, crypto.randomUUID(), JSON.stringify({})]
    );
  });

  return r1.id;
}

async function ensureShift(courierId, tracker) {
  const existing = await pool.query(
    'SELECT id FROM app.shifts WHERE courier_id = $1 AND ended_at IS NULL',
    [courierId]
  );
  if (existing.rows.length > 0) return existing.rows[0].id;
  const res = await runAsAuthenticated(courierId, async (c) => {
    const { rows } = await c.query('SELECT api.start_shift() AS res');
    return rows[0].res;
  });
  tracker.shiftIds.push(res.id);
  return res.id;
}

async function cleanupTracker(tracker) {
  if (tracker.orderIds.length > 0) {
    await pool.query('DELETE FROM app.idempotency_keys WHERE order_id = ANY($1::uuid[])', [tracker.orderIds]);
    await pool.query('DELETE FROM app.orders WHERE id = ANY($1::uuid[])', [tracker.orderIds]);
  }
  if (tracker.shiftIds.length > 0) {
    await pool.query('DELETE FROM app.shifts WHERE id = ANY($1::uuid[])', [tracker.shiftIds]);
  }
}

async function main() {
  let passed = 0;
  // These cases drive the office's manual path (review, approve, offer): automatic dispatch would approve the
  // order at create and offer it on its own.
  const { rows: [{ auto_dispatch: autoBefore }] } = await pool.query(
    'SELECT auto_dispatch FROM app.settings WHERE city_id = $1', [CITY_ID]);
  await pool.query('UPDATE app.settings SET auto_dispatch = false WHERE city_id = $1', [CITY_ID]);

  try {
    // 1. Two admins offer the SAME approved order concurrently -> exactly 1 wins
    {
      const t = { orderIds: [], shiftIds: [] };
      try {
        await ensureShift(COUR1_ID, t);
        await ensureShift(COUR2_ID, t);
        const orderId = await createApprovedOrder('Concurrent same-order offer', t);

        const [r1, r2] = await Promise.allSettled([
          runAsAuthenticated(ADMIN1_ID, (c) =>
            c.query('SELECT api.order_command($1,$2,$3,$4,$5) AS res', [
              orderId, 'offer', 3, crypto.randomUUID(), JSON.stringify({ courier_id: COUR1_ID })
            ])
          ),
          runAsAuthenticated(ADMIN2_ID, (c) =>
            c.query('SELECT api.order_command($1,$2,$3,$4,$5) AS res', [
              orderId, 'offer', 3, crypto.randomUUID(), JSON.stringify({ courier_id: COUR2_ID })
            ])
          ),
        ]);

        const successes = [r1, r2].filter((r) => r.status === 'fulfilled');
        const failures = [r1, r2].filter((r) => r.status === 'rejected');
        assert.equal(successes.length, 1, 'exactly one admin offer wins on the same order');
        assert.equal(failures.length, 1, 'exactly one admin offer loses on the same order');
        assert.equal(failures[0].reason.code, 'PT409', 'losing offer fails with version_conflict (PT409)');
        assert.equal(failures[0].reason.message, 'version_conflict');

        const offers = await pool.query('SELECT count(*)::int AS cnt FROM app.dispatch_offers WHERE order_id = $1', [orderId]);
        assert.equal(offers.rows[0].cnt, 1, 'exactly 1 dispatch_offers row written');

        console.log('ok 1 - two admins offer same order concurrently: exactly one wins');
        passed += 1;
      } finally {
        await cleanupTracker(t);
      }
    }

    // 2. One courier offered TWO different orders at once -> exactly 1 wins
    {
      const t = { orderIds: [], shiftIds: [] };
      try {
        await ensureShift(COUR1_ID, t);
        const orderA = await createApprovedOrder('Concurrent same-courier A', t);
        const orderB = await createApprovedOrder('Concurrent same-courier B', t);

        const [r1, r2] = await Promise.allSettled([
          runAsAuthenticated(ADMIN1_ID, (c) =>
            c.query('SELECT api.order_command($1,$2,$3,$4,$5) AS res', [
              orderA, 'offer', 3, crypto.randomUUID(), JSON.stringify({ courier_id: COUR1_ID })
            ])
          ),
          runAsAuthenticated(ADMIN2_ID, (c) =>
            c.query('SELECT api.order_command($1,$2,$3,$4,$5) AS res', [
              orderB, 'offer', 3, crypto.randomUUID(), JSON.stringify({ courier_id: COUR1_ID })
            ])
          ),
        ]);

        const successes = [r1, r2].filter((r) => r.status === 'fulfilled');
        const failures = [r1, r2].filter((r) => r.status === 'rejected');
        assert.equal(successes.length, 1, 'exactly one offer to the same courier wins');
        assert.equal(failures.length, 1, 'exactly one offer to the same courier loses');
        assert.equal(failures[0].reason.code, 'PT422', 'losing offer fails with guard_failed:courier_busy (PT422)');
        assert.equal(failures[0].reason.message, 'guard_failed:courier_busy');

        const activeForCourier = await pool.query(
          "SELECT count(*)::int AS cnt FROM app.orders WHERE courier_id = $1 AND state IN ('offered','accepted','at_source','price_pending','purchased','on_the_way','arrived')",
          [COUR1_ID]
        );
        assert.equal(activeForCourier.rows[0].cnt, 1, 'courier holds exactly 1 active/offered order');

        console.log('ok 2 - one courier offered two orders concurrently: exactly one wins');
        passed += 1;
      } finally {
        await cleanupTracker(t);
      }
    }

    // 3. Same command 5 times in parallel with same idempotency_key runs ONCE
    {
      const t = { orderIds: [], shiftIds: [] };
      try {
        await ensureShift(COUR2_ID, t);
        const orderId = await createApprovedOrder('Parallel 5x idempotency', t);
        const idemKey = crypto.randomUUID();

        const results = await Promise.all(
          Array.from({ length: 5 }, () =>
            runAsAuthenticated(ADMIN1_ID, async (c) => {
              const { rows } = await c.query(
                'SELECT api.order_command($1,$2,$3,$4,$5) AS res',
                [orderId, 'offer', 3, idemKey, JSON.stringify({ courier_id: COUR2_ID })]
              );
              return rows[0].res;
            })
          )
        );

        const firstEventId = results[0].event_id;
        for (const r of results) {
          assert.deepEqual(r, results[0], 'all 5 parallel calls return identical response');
        }

        const evRows = await pool.query(
          "SELECT count(*)::int AS cnt FROM app.order_events WHERE order_id = $1 AND action = 'offer'",
          [orderId]
        );
        const obRows = await pool.query(
          'SELECT count(*)::int AS cnt FROM app.outbox WHERE event_id = $1',
          [firstEventId]
        );
        const ordRow = await pool.query('SELECT version, state FROM app.orders WHERE id = $1', [orderId]);

        assert.equal(evRows.rows[0].cnt, 1, 'exactly 1 offer event created');
        assert.equal(obRows.rows[0].cnt, 1, 'exactly 1 outbox row created for the event');
        assert.equal(ordRow.rows[0].version, 4, 'version incremented exactly once (3 -> 4)');
        assert.equal(ordRow.rows[0].state, 'offered');

        console.log('ok 3 - same command 5x in parallel runs once with identical stored response');
        passed += 1;
      } finally {
        await cleanupTracker(t);
      }
    }

    // 4. Two outbox workers never claim the same row (S9: creates its OWN 12 outbox rows!)
    {
      const t = { orderIds: [], shiftIds: [] };
      try {
        // Create 4 approved orders -> 4 * 3 = 12 fresh outbox rows owned solely by this test
        for (let i = 0; i < 4; i++) {
          await createApprovedOrder(`Outbox test order ${i}`, t);
        }

        const pendingBefore = await pool.query(
          'SELECT count(*)::int AS cnt FROM app.outbox WHERE order_id = ANY($1::uuid[]) AND delivered_at IS NULL',
          [t.orderIds]
        );
        assert.equal(pendingBefore.rows[0].cnt, 12, 'test 4 created its own 12 pending outbox rows');

        const nowIso = new Date(Date.now() + 1000).toISOString();
        const [w1, w2] = await Promise.all([
          runAsServiceRole(async (c) => {
            const { rows } = await c.query('SELECT id FROM app.claim_outbox($1, $2::timestamptz)', [5, nowIso]);
            return rows.map((r) => r.id);
          }),
          runAsServiceRole(async (c) => {
            const { rows } = await c.query('SELECT id FROM app.claim_outbox($1, $2::timestamptz)', [5, nowIso]);
            return rows.map((r) => r.id);
          }),
        ]);

        assert.equal(w1.length, 5, 'worker 1 claimed 5 rows');
        assert.equal(w2.length, 5, 'worker 2 claimed 5 rows');
        const set1 = new Set(w1);
        const overlap = w2.filter((id) => set1.has(id));
        assert.equal(overlap.length, 0, 'two concurrent outbox workers never claim the same row');

        const deliveredCount = await runAsServiceRole(async (c) => {
          const { rows } = await c.query('SELECT app.mark_outbox_delivered($1::uuid[]) AS cnt', [[...w1, ...w2]]);
          return rows[0].cnt;
        });
        assert.equal(deliveredCount, 10, 'mark_outbox_delivered marks all 10 rows delivered');

        console.log('ok 4 - two concurrent outbox workers claim disjoint rows (0 overlap, own rows)');
        passed += 1;
      } finally {
        await cleanupTracker(t);
      }
    }

    // 5. B2: accept_offer vs expire_offers on the same offer, 50 rounds, NO 40P01, exactly one outcome each round
    {
      const t = { orderIds: [], shiftIds: [] };
      let acceptWins = 0;
      let expireWins = 0;
      const ROUNDS = 50;
      try {
        await ensureShift(COUR1_ID, t);

        for (let i = 0; i < ROUNDS; i++) {
          const orderId = await createApprovedOrder(`B2 race round ${i}`, t);
          await runAsAuthenticated(ADMIN1_ID, (c) =>
            c.query('SELECT api.order_command($1,$2,$3,$4,$5)', [
              orderId, 'offer', 3, crypto.randomUUID(), JSON.stringify({ courier_id: COUR1_ID })
            ])
          );

          // Set expires_at just ahead of now() so accept_offer is eligible, while expire_offers(p_now = now + 5s)
          // ALSO sees it as expired — both sessions genuinely race on the exact same order & offer rows.
          await pool.query(
            "UPDATE app.dispatch_offers SET expires_at = now() + interval '2 seconds' WHERE order_id = $1 AND status = 'pending'",
            [orderId]
          );
          const futureNow = new Date(Date.now() + 5000).toISOString();

          // Pre-arm both sessions (BEGIN + role/JWT setup done before the barrier) so both queries collide simultaneously
          const acceptClient = await pool.connect();
          const expireClient = await pool.connect();
          let acceptRes, expireRes;
          try {
            await acceptClient.query('BEGIN');
            await acceptClient.query(
              "SELECT set_config('request.jwt.claims', $1, true)",
              [JSON.stringify({ sub: COUR1_ID, role: 'authenticated' })]
            );
            await acceptClient.query('SET LOCAL ROLE authenticated');

            await expireClient.query('BEGIN');
            await expireClient.query('SET LOCAL ROLE service_role');

            [acceptRes, expireRes] = await Promise.allSettled([
              (async () => {
                try {
                  const { rows } = await acceptClient.query(
                    'SELECT api.order_command($1,$2,$3,$4,$5) AS res',
                    [orderId, 'accept_offer', 4, crypto.randomUUID(), JSON.stringify({})]
                  );
                  await acceptClient.query('COMMIT');
                  return rows[0].res;
                } catch (err) {
                  await acceptClient.query('ROLLBACK').catch(() => {});
                  throw err;
                }
              })(),
              (async () => {
                try {
                  const { rows } = await expireClient.query(
                    'SELECT app.expire_offers($1::timestamptz) AS cnt',
                    [futureNow]
                  );
                  await expireClient.query('COMMIT');
                  return rows[0].cnt;
                } catch (err) {
                  await expireClient.query('ROLLBACK').catch(() => {});
                  throw err;
                }
              })(),
            ]);
          } finally {
            acceptClient.release();
            expireClient.release();
          }

          // Assert ZERO deadlocks (40P01)
          if (acceptRes.status === 'rejected') {
            assert.notEqual(acceptRes.reason.code, '40P01', `round ${i}: accept_offer hit deadlock 40P01`);
          }
          if (expireRes.status === 'rejected') {
            assert.notEqual(expireRes.reason.code, '40P01', `round ${i}: expire_offers hit deadlock 40P01`);
          }
          assert.equal(expireRes.status, 'fulfilled', `round ${i}: expire_offers must not error: ${expireRes.reason}`);

          const { rows: ordRows } = await pool.query(
            'SELECT state, courier_id, version FROM app.orders WHERE id = $1',
            [orderId]
          );
          const { rows: offRows } = await pool.query(
            'SELECT status FROM app.dispatch_offers WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1',
            [orderId]
          );

          const ord = ordRows[0];
          const off = offRows[0];
          const accepted = acceptRes.status === 'fulfilled';
          const expired = expireRes.value === 1;

          // Exactly one outcome per round
          assert.equal(accepted !== expired, true, `round ${i}: expected exactly one outcome (accepted=${accepted}, expired=${expired}, state=${ord.state}, offer=${off.status})`);

          if (accepted) {
            acceptWins += 1;
            assert.equal(ord.state, 'accepted', `round ${i}: accepted order state`);
            assert.equal(ord.courier_id, COUR1_ID, `round ${i}: accepted courier_id`);
            assert.equal(off.status, 'accepted', `round ${i}: accepted offer status`);
            // Free courier 1 for next round by cancelling
            await runAsAuthenticated(ADMIN1_ID, (c) =>
              c.query('SELECT api.order_command($1,$2,$3,$4,$5)', [
                orderId, 'cancel', ord.version, crypto.randomUUID(), JSON.stringify({})
              ])
            );
          } else {
            expireWins += 1;
            assert.equal(ord.state, 'approved', `round ${i}: expired order state`);
            assert.equal(ord.courier_id, null, `round ${i}: expired courier_id cleared`);
            assert.equal(off.status, 'expired', `round ${i}: expired offer status`);
          }
        }

        console.log(`ok 5 - B2 accept_offer vs expire_offers (${ROUNDS} rounds, 0 deadlocks, accept=${acceptWins}, expire=${expireWins})`);
        passed += 1;
      } finally {
        await cleanupTracker(t);
      }
    }

    // 6. S1: end_shift vs offer race (50 rounds) -> NEVER an offered order for a courier without an open shift
    {
      const t = { orderIds: [], shiftIds: [] };
      let offerWins = 0;
      let endShiftWins = 0;
      const ROUNDS = 50;
      try {
        for (let i = 0; i < ROUNDS; i++) {
          await ensureShift(COUR1_ID, t);
          const orderId = await createApprovedOrder(`S1 race round ${i}`, t);

          // Pre-arm both sessions before the race barrier so offer and end_shift collide simultaneously
          const offerClient = await pool.connect();
          const endClient = await pool.connect();
          let offerRes, endRes;
          try {
            await offerClient.query('BEGIN');
            await offerClient.query(
              "SELECT set_config('request.jwt.claims', $1, true)",
              [JSON.stringify({ sub: ADMIN1_ID, role: 'authenticated' })]
            );
            await offerClient.query('SET LOCAL ROLE authenticated');

            await endClient.query('BEGIN');
            await endClient.query(
              "SELECT set_config('request.jwt.claims', $1, true)",
              [JSON.stringify({ sub: COUR1_ID, role: 'authenticated' })]
            );
            await endClient.query('SET LOCAL ROLE authenticated');

            [offerRes, endRes] = await Promise.allSettled([
              (async () => {
                try {
                  const { rows } = await offerClient.query(
                    'SELECT api.order_command($1,$2,$3,$4,$5) AS res',
                    [orderId, 'offer', 3, crypto.randomUUID(), JSON.stringify({ courier_id: COUR1_ID })]
                  );
                  await offerClient.query('COMMIT');
                  return rows[0].res;
                } catch (err) {
                  await offerClient.query('ROLLBACK').catch(() => {});
                  throw err;
                }
              })(),
              (async () => {
                try {
                  const { rows } = await endClient.query('SELECT api.end_shift() AS res');
                  await endClient.query('COMMIT');
                  return rows[0].res;
                } catch (err) {
                  await endClient.query('ROLLBACK').catch(() => {});
                  throw err;
                }
              })(),
            ]);
          } finally {
            offerClient.release();
            endClient.release();
          }

          if (offerRes.status === 'rejected') {
            assert.notEqual(offerRes.reason.code, '40P01', `S1 round ${i}: offer hit deadlock 40P01`);
          }
          if (endRes.status === 'rejected') {
            assert.notEqual(endRes.reason.code, '40P01', `S1 round ${i}: end_shift hit deadlock 40P01`);
          }

          // Invariant check: NEVER an offered order for a courier without an open shift
          const { rows: violRows } = await pool.query(
            `SELECT count(*)::int AS cnt
             FROM app.orders o
             WHERE o.id = $1
               AND o.state = 'offered'
               AND NOT EXISTS (
                 SELECT 1 FROM app.shifts s
                 WHERE s.courier_id = o.courier_id AND s.ended_at IS NULL
               )`,
            [orderId]
          );
          assert.equal(violRows[0].cnt, 0, `S1 round ${i}: invariant broken — offered order exists for courier with no open shift!`);

          const offerOk = offerRes.status === 'fulfilled';
          const endOk = endRes.status === 'fulfilled';
          assert.equal(offerOk !== endOk, true, `S1 round ${i}: expected mutually exclusive outcome (offerOk=${offerOk}, endOk=${endOk})`);

          if (offerOk) {
            offerWins += 1;
            assert.equal(endRes.reason.code, 'PT422');
            assert.equal(endRes.reason.message, 'guard_failed:active_order_held');
            // Cancel offered order so courier 1 is free for next round
            await runAsAuthenticated(ADMIN1_ID, (c) =>
              c.query('SELECT api.order_command($1,$2,$3,$4,$5)', [
                orderId, 'cancel', 4, crypto.randomUUID(), JSON.stringify({})
              ])
            );
          } else {
            endShiftWins += 1;
            assert.equal(offerRes.reason.code, 'PT422');
            assert.equal(offerRes.reason.message, 'guard_failed:courier_off_shift');
          }
        }

        console.log(`ok 6 - S1 end_shift vs offer (${ROUNDS} rounds, 0 invariant breaks, offer=${offerWins}, end_shift=${endShiftWins})`);
        passed += 1;
      } finally {
        await cleanupTracker(t);
      }
    }

    // 7. K2: app.canonical_phone matches every case in the shared table
    {
      const casesPath = path.resolve(__dirname, '..', 'canonical-phone-cases.json');
      const cases = JSON.parse(fs.readFileSync(casesPath, 'utf8'));
      for (const c of cases) {
        const { rows } = await pool.query('SELECT app.canonical_phone($1) AS actual', [c.input]);
        assert.equal(
          rows[0].actual,
          c.expected,
          `K2 app.canonical_phone(${JSON.stringify(c.input)}): expected ${JSON.stringify(c.expected)}, got ${JSON.stringify(rows[0].actual)}`
        );
      }
      console.log(`ok 7 - K2 app.canonical_phone matches all ${cases.length} shared cases`);
      passed += 1;
    }

    console.log(`Concurrency tests: ${passed}/7 passed`);
  } finally {
    await pool.query('UPDATE app.settings SET auto_dispatch = $2 WHERE city_id = $1', [CITY_ID, autoBefore]);
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
