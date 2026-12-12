# Handoff, 2026-12-11

## State
- Branch `main`, public repo: https://github.com/ahmedashraf0001/minya-delivery. `minya-delivery` and "مشوار" are temporary names.
- Plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`, `docs/CUSTOMER_API.md`. Rules for every screen: `docs/VISUAL_RULES.md`. Deployed 2026-12-12 (see Production below).
- `supabase/` and `edge/`: orders, dispatch, sign-in, admin and customer API, live hub.
- `dashboard/`: flat live map, review, offer, sign-in, all connected to the server. `npm run test:live` proves it against the local stack.
- `android/`: customer sign-in and order screens. The courier app has sign-in, shift (location foreground service, courier socket), offer, steps, price + receipt upload and delivery (`feature/courier`). `core/media` holds PhotoProcessor for both features.
- `map/`: town map, street graph and rider pictures used by the dashboard and the apps.
- Local stack: `npm run db:start` at the root (Docker Desktop must run). The hook secret is in the ignored `supabase/.env.local`.

## Production (2026-12-12)
- Supabase project `minya-delivery` (ref `kuctbkyyyrummmrzihxp`, Frankfurt, free) in org AHMEDSOrg. CLI: `npx supabase link --project-ref kuctbkyyyrummmrzihxp`, then `npx supabase db push --linked --yes`. First data: `supabase/production/bootstrap.sql` (town, settings 9:00 to 24:00, one zone; fees and caps marked OWNER are placeholders).
- Auth/API config: `node supabase/production/make-config.mjs <worker-url>`, then `npx supabase config push --workdir .agents/runs/prod-supabase --remote=kuctbkyyyrummmrzihxp --yes` with `supabase/.env.production` exported (it holds the hook secret).
- Worker: https://minya-delivery-edge.ashrafalaslogy90.workers.dev (Cloudflare free). `cd edge && npx wrangler deploy`. Secrets set with `wrangler secret bulk`; generated ones are in the ignored `supabase/.env.production`.
- Firebase project `minya-delivery`: both Android apps registered; `google-services.json` files and `supabase/firebase-admin.json` are local only (ignored). The Worker has the FCM secrets; the key was checked against Google.
- Not yet: SMS provider (sign-in codes do not go out), dashboard hosting, Play listing.

## Next
1. `P2-android-courier`: done. Look at it with `APP=courier android/scripts/look.sh shot <offer|to_shop|at_shop|price_pending|purchased|to_customer|arrived>`; `tap "<text>"`, `type`, `enter`, `hidekb` drive it. Not tried yet on a real phone with GPS and the live server.
2. Track (customer) is done. Open question to the owner: cap the rider at 88 dp instead of 124 dp when zoomed in (`LiveTripPainter.kt`).
3. UI v5 (`design/v5`, approved 2026-12-12). Phase 1 done: night theme (neutral grey), motion (`MinyaMotion`, `riseIn`, screen transitions, `RiderLoader`), splash, intro, location and battery explanations, حسابي with theme choice, courier offer card motion and «فيه مشكلة؟». Phase 2 done (migration `20261212000001_hours_rating_account.sql`): opening hours per city (production row must get `open_minute` 540, `close_minute` 1440; the dev seed is always open), «مقفولين» card on home and screen instead of a new order, forced update (`min_customer_version`, `min_courier_version` against versionCode, `GET /v1/app`), rating after delivery, account deletion in حسابي (`DELETE /v1/me`), night map style, courier heads-up with sound for an offer while the app is behind. Not done: the full-screen offer over the lock screen (Play allows that permission only for calling and alarm apps), the customer's push permission (waits for push). `MINYA_SUPPORT_PHONE` and `MINYA_ADMIN_PHONE` in local.properties turn on the help and office links.
4. Payments, courier float and settlements (phase 4) wait for the owner's answers below.

## Known gaps
- Orders have no short number on the server.
- The street data has no one-way information, so a drawn trip may go against a one-way street. Fetch OpenStreetMap again with the one-way tags.
- The server does not report a courier's float, so the dashboard does not show it.

## How work runs
- See the app without a server: `android/scripts/look.sh` (run `look.sh emulator` as a background task, then `wait`, `install`, `shot <scene>`, `film`, `size 360dp|largest|normal`). It opens the debug-only LookActivity, which replays a ride on the real map, and saves screenshot, visible texts, errors and frame times in `.agents/runs/look/`. Emulator frame times are not phone frame times.
- agy has only Gemini Hydrogen (2026-12-11): light tasks go there, Claude does the heavy ones itself (owner).
- One heavy thing at a time on this machine: never the emulator and the database or the live test together.
- Claude writes `.agents/briefs/<id>-body.txt` and dispatches through the `agy-relay` MCP. Pass `model`, `effort` and `forceModel: true`: without it a used-up Gemini quota silently switches the run to Claude Sonnet.
- Watch runs with `~/agy-relay/data/wait-run.sh <runId> "<label>"` in the background. It returns on finish, quota error or 25 minutes of silence.
- The relay keeps a model blocked for 5 h after a quota error even if the quota returns earlier: `agy_models` with `clearQuota: "*"`.
- Fresh conversation for every fix round. Haiku reviews; Sonnet for auth, permissions and money. Claude runs the gates, looks at the screenshots and commits.
- The owner writes Egyptian Arabic, wants short replies, and is often on Remote Control.

## Waiting on the owner
2. App name.
3. 20 real addresses in Minya al-Qamh.
4. Whose money the courier float is, and who carries a refused delivery.
5. Partner share and the fee per zone.
6. Business accounts for Vodafone Cash and InstaPay, and the refund policy.
7. Legal review of medicine delivery.
8. SMS provider for Egypt, CAPTCHA, and a Firebase project (before launch).
