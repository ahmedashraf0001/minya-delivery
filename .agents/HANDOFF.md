# Handoff, 2026-12-10 evening

## State
- Branch `main`, public repo: https://github.com/ahmedashraf0001/minya-delivery. `minya-delivery` and "مشوار" are temporary names.
- Plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`. Load test: `docs/LOAD_TEST.md`.
- Phase 1 code is done and reviewed: `supabase/` (330 pgTAP, 7 concurrency tests) and `edge/` (77 tests, 11 end-to-end checks against the local stack). Nothing is deployed.
- Design: the owner rejected `design/v3/app` as far too much and wants minimalist. `design/v4` (four calm screens) was sent to the owner and needs approval. The map and rider in `design/v3/kit` are reused. No UI code before approval.
- Local stack: `npm run db:start` at the root (Docker Desktop must run). The hook secret is created in the ignored `supabase/.env.local`.

## Next
1. Owner approves the design. Then rewrite `docs/VISUAL_RULES.md` from `design/v3` (palette, type, motion M1 to M7, map rules).
2. Phase 2: the whole order journey in real apps. Dashboard (React, TypeScript, Vite) can start at once. Android needs Android Studio or the command line SDK.
3. Decide the Android map engine: the plan says Google Maps SDK, the design uses MapLibre with OpenStreetMap data. MapLibre keeps the approved look and has no usage fee but needs a tile source; Google has better place search. Test with the owner's 20 addresses.

## How work runs
- Claude writes `.agents/briefs/<id>-body.txt` and dispatches through the `agy-relay` MCP. Pass `model`, `effort` and `forceModel: true`: without it a used-up Gemini quota silently switches the run to Claude Sonnet.
- Watch runs with `~/agy-relay/data/wait-run.sh <runId> "<label>"` in the background. It returns on finish, quota error or 25 minutes of silence.
- The relay keeps a model blocked for 5 h after a quota error even if the quota returns earlier: `agy_models` with `clearQuota: "*"`.
- Fresh conversation for every fix round. Haiku reviews; Sonnet for auth, permissions and money. Claude runs the gates, looks at the screenshots and commits.
- The owner writes Egyptian Arabic, wants short replies, and is often on Remote Control.

## Waiting on the owner
1. Design approval and palette choice.
2. App name.
3. 20 real addresses in Minya al-Qamh.
4. Whose money the courier float is, and who carries a refused delivery.
5. Partner share and the fee per zone.
6. Business accounts for Vodafone Cash and InstaPay, and the refund policy.
7. Legal review of medicine delivery.
8. SMS provider for Egypt, CAPTCHA, and a Firebase project (before launch).
9. Android Studio: the verified installer is in `E:\Android\installers`; the Windows prompt needs the owner at the PC. JDK 17 is in `E:\Android\jdk`.
