# Handoff, 2026-12-10 14:05

## State
- Branch `main`, public repo: https://github.com/ahmedashraf0001/minya-delivery. `minya-delivery` and "مشوار" are temporary names.
- Approved plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`.
- CityHub (`edge/`): reviewed, 27 tests pass, tested on Cloudflare, test Worker deleted. Results and gaps: `docs/LOAD_TEST.md`.
- Design: flows accepted in `design/mockup`. The owner then asked for less minimalism, less clutter, a good coordinated palette, strong animation, and a better map and courier figure. `design/v3` is the current direction. The owner has not seen it yet.
- Drive C: has 90 GB free, E: 25 GB. Docker Desktop is running.

## Two agy runs were in flight when this was written
Both started from the previous Claude session and are child processes of it. If that session or the app closes, they stop. Check each with `agy_run_status`, or the `"status"` in `~/agy-relay/data/runs/<runId>/result.json`. If one says `running` but no `agy.exe` process exists, it died: its files are still in the working tree, so dispatch a fresh run that reads them and continues. Do not start a second run while the first is alive.

1. `P0-v3-kit`, run `run-20261210114138-83d77d`, briefs `P0-v3-kit-fix1.txt` then `P0-v3-kit-body.txt`.
   - Seen in `design/v3/kit/shots/rider-round-7.png`: hands now stay on the handlebars in the lean and steering views, the box is clean yellow, the shadow has a contact part and a soft part. The rider looks done.
   - Open: the whole map part, `index.html` under 8 MB, and all of VERIFY. Nobody has reviewed the map. Look at every map screenshot before showing the owner.
2. `P1-db`, run `run-20261210114114-6b4f2c`, brief `P1-db-body.txt`.
   - Five migrations, a seed and the first two test files were written. No test result seen yet.
   - It also created `package.json` and `package-lock.json` at the repo root. Decide whether they belong there.

All of their output is uncommitted on purpose. Commit each only after its review.

## Next
1. `P0-v3-kit`: review the images, send a fix round if the map is weak, commit.
2. `P1-db`: Sonnet review (roles, RLS, transitions), rerun the tests yourself, commit.
3. `P0-v3-app`: screens and motion on top of the kit. Write the brief. Motion ideas already promised: the order goes into the box, the box closes and the bike moves onto the map; a camera flight down to the courier; arrival with braking and the box opening; swipe to accept with a pulsing countdown. Show the owner, get approval, then update `docs/VISUAL_RULES.md`.
4. `P1-worker-auth`: ticket endpoint, order commands, outbox relay, phone sign-in, and the ghost socket fix from `docs/LOAD_TEST.md`.

## How work runs
- Claude writes `.agents/briefs/<id>-body.txt` and dispatches through the `agy-relay` MCP, which the owner asked for. Pass both `model` and `effort`, or the preset overrides the model. Use `async: true` and wait with a background loop on `result.json`. Use a fresh conversation for fix rounds: a resumed one may lose the ability to run commands.
- Haiku reviews; Sonnet for auth, permissions and money. Claude runs the gates and commits.
- The first agy run after a reboot can fail on sign-in. The next one started seconds later and worked.
- The owner writes Egyptian Arabic and wants short replies in it.

## Waiting on the owner
1. App name.
2. 20 real addresses in Minya al-Qamh to test map quality.
3. Whose money the courier float is, and who carries a refused delivery.
4. Partner share and the fee per zone.
5. Business accounts for Vodafone Cash and InstaPay, and the refund policy.
6. Legal review of medicine delivery.
7. Android Studio: the verified installer is in `E:\Android\installers`, not installed (the Windows prompt was cancelled). Retry when the owner is at the PC. JDK 17 is ready in `E:\Android\jdk`.
