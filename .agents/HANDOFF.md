# Handoff, 2026-12-11

## State
- Branch `main`, public repo: https://github.com/ahmedashraf0001/minya-delivery. `minya-delivery` and "مشوار" are temporary names.
- Plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`, `docs/CUSTOMER_API.md`. Rules for every screen: `docs/VISUAL_RULES.md`. Nothing is deployed.
- `supabase/` and `edge/`: orders, dispatch, sign-in, admin and customer API, live hub.
- `dashboard/`: flat live map, review, offer, sign-in, all connected to the server. `npm run test:live` proves it against the local stack.
- `android/`: customer sign-in and order screens. The courier app has sign-in and shift only.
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
2. `P2-android-courier`: offers, steps, price, camera that follows; brief not written yet.
3. Payments, courier float and settlements (phase 4) wait for the owner's answers below.

## Known gaps
- Orders have no short number on the server.
- The street data has no one-way information, so a drawn trip may go against a one-way street. Fetch OpenStreetMap again with the one-way tags.
- The server does not report a courier's float, so the dashboard does not show it.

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
