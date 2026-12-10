# Handoff, 2026-12-11

## State
- Branch `main`, public repo: https://github.com/ahmedashraf0001/minya-delivery. `minya-delivery` and "مشوار" are temporary names.
- Plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`. Load test: `docs/LOAD_TEST.md`.
- Phase 1 code is done and reviewed: `supabase/` (330 pgTAP, 7 concurrency tests) and `edge/` (77 tests, 11 end-to-end checks against the local stack). Nothing is deployed.
- Design: direction A in `design/explore` is approved (2026-12-11). Rules: `docs/VISUAL_RULES.md`. v3 and v4 were not chosen.
- Local stack: `npm run db:start` at the root (Docker Desktop must run). The hook secret is created in the ignored `supabase/.env.local`.

## Next
1. `P2-admin-api` and `P2-dash-base` are running; then `P2-dash-live` connects the dashboard.
2. Android apps after Android Studio and the SDK are installed.
3. Maps: MapLibre with a bundled town map, `docs/adr/0001-maplibre-with-bundled-map.md`.

## How work runs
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
9. Android Studio: the verified installer is in `E:\Android\installers`; the Windows prompt needs the owner at the PC. JDK 17 is in `E:\Android\jdk`.
