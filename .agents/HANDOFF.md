# Handoff, 2026-12-10 (end of day 1)

## State
- Branch `main`, public GitHub repo. The app name is undecided; `minya-delivery` and "مشوار" are temporary.
- Approved plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`.
- CityHub (`edge/`): reviewed, 27 tests pass, tested on Cloudflare. Results and gaps: `docs/LOAD_TEST.md`.
- Design: flows accepted in `design/mockup`. The owner then asked for less minimalism, less clutter, a good coordinated palette, strong animation, and a better map and courier figure. `design/explore` was a step on the way. `design/v3` is the current direction.

## Start here
1. Free space on drive C: first (39 MB left). It stopped the last agy run and blocks Docker.
2. Finish `P0-v3-kit` in a fresh agy conversation (brief `.agents/briefs/P0-v3-kit-body.txt`). The run died at 03:13 while editing `map-controller.js`, `verify.mjs`, `optimize-atlases.mjs` and `build.mjs`, so `index.html` is older than its sources. The map part has not been reviewed.
   - The rider (round 4, `design/v3/kit/shots/rider-round-4.png`) is good. Fix: hands leave the handlebars when the bike leans or steers (lid open, night lean, signal lost); the yellow box renders muddy instead of `#FFC21A`.
3. Then `P0-v3-app`: screens and motion on top of the kit. Show the owner, get approval, update `docs/VISUAL_RULES.md`.
4. `P1-db` is briefed and can run in parallel once Docker runs.

## How work runs
- Claude writes `.agents/briefs/<id>-body.txt` and dispatches through the `agy-relay` MCP, which the owner asked for. Pass both `model` and `effort`, or the preset overrides the model. Use a fresh conversation for fix rounds: a resumed one may lose the ability to run commands.
- Haiku reviews; Sonnet for auth, permissions and money. Claude runs the gates and commits.

## Waiting on the owner
1. App name.
2. 20 real addresses in Minya al-Qamh to test map quality.
3. Whose money the courier float is, and who carries a refused delivery.
4. Partner share and the fee per zone.
5. Business accounts for Vodafone Cash and InstaPay, and the refund policy.
6. Legal review of medicine delivery.
7. Android Studio: the verified installer is in `E:\Android\installers`, not installed (the Windows prompt was cancelled). JDK 17 is ready in `E:\Android\jdk`.
