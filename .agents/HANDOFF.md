# Handoff, 2026-12-12

## State
- Branch `main`, public repo: https://github.com/ahmedashraf0001/minya-delivery. `minya-delivery` and "مشوار" are temporary names.
- Plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`, `docs/CUSTOMER_API.md`, `docs/COURIER_API.md`. Rules for every screen: `docs/VISUAL_RULES.md`. Nothing is deployed.
- `supabase/` and `edge/`: orders, dispatch, sign-in, admin and customer API, live hub.
- `dashboard/`: flat live map, review, offer, sign-in, all connected to the server. `npm run test:live` proves it against the local stack.
- `android/`: customer sign-in, order screens and live tracking (branch `claude/android-track`); the courier app
  with shift, offers, order steps, photos and live position (branch `claude/android-courier`, built on the tracking branch).
- `map/`: town map, street graph and rider pictures used by the dashboard and the apps.
- Local stack: `npm run db:start` at the root (Docker Desktop must run). The hook secret is in the ignored `supabase/.env.local`.

## Next
1. `P2-android-track`: code is on branch `claude/android-track`, not merged. Still to do on the owner's machine:
   `./gradlew connectedDebugAndroidTest` (adds screenshots `order-track-live|waiting|lost|arrived`), look at them,
   one run against the local stack with a courier sending positions, then Sonnet review of
   `core/network/.../MinyaCourierTracker.kt` and `OrderDetailViewModel` tracking, then merge.
   What it is: order screen in states accepted..arrived shows the flat live map on top and the order in a sheet;
   one card says who, where to, distance and "حوالي N دقايق" (street distance / `courier_speed_kmh`).
   Ticket + WebSocket per `docs/REALTIME_PROTOCOL.md` client rules; `evt` triggers a refetch; `lost` greys the rider.
   Street routing is a Kotlin port of the dashboard's router (`core/domain/.../tracking`). The rider uses the
   sprite sheets of `map/sprites`. All maps are now flat, north up (pitch 0), as the visual rules say.
2. `P2-android-courier`: code on branch `claude/android-courier` (on top of `claude/android-track`; merge track first).
   Brief: `.agents/briefs/P2-android-courier-body.txt`. Server part: migration `20261212000001_courier_api.sql`,
   route `POST /v1/courier/uploads`, `shift` in `/v1/courier/current`, Storage check for price/receipt photos.
   Passed in the cloud: 417 pgTAP + 7 concurrency, 104 Worker tests, e2e (real uploads, loc frame relayed to the
   customer), Android lint + all unit tests + debug/release builds.
   Still to do on the owner's machine: `connectedDebugAndroidTest` (adds `CourierShiftUiTest` and screenshots
   `courier-*`), look at them, one run on a real phone with GPS through a whole order, Sonnet review of
   `CourierWork` (idempotency, money: `collected_piastres` = server's `amount_due_piastres`) and of the new SQL
   (`prepare_courier_upload`, `courier_offer_trip_m`, `my_open_shift`), then merge.
3. Payments, courier float and settlements (phase 4) wait for the owner's answers below.

## Known gaps
- Orders have no short number on the server.
- The street data has no one-way information, so a drawn trip may go against a one-way street. Fetch OpenStreetMap again with the one-way tags.
- The server does not report a courier's float, so the dashboard does not show it.
- Courier price/receipt photos that were uploaded but never sent with a command stay in Storage: the orphan cleanup
  only removes files whose order does not exist.
- The courier app shows distance, not minutes, to the next stop (it has no `courier_speed_kmh`), and no earnings
  until the partner share is agreed.
- Offer countdown uses the phone's clock against the server's `offer_expires_at`; a wrong phone clock shows a wrong
  countdown, but the server still decides.

## How work runs
- Cloud sessions: environment "minya-delivery" allows dl.google.com for the Android SDK; no KVM there, so no emulator.
  `android/gradlew` had no exec bit; it is set now.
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
