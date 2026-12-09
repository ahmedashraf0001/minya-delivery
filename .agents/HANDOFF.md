# Handoff — 2026-12-10 (phase 0 started)

## State
- New repo, branch `main`, no remote yet. The app name is undecided; `minya-delivery` and the wordmark "مشوار" are temporary.
- Approved plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`.

## How work runs
- Claude writes `.agents/briefs/<id>-body.txt` and dispatches through the `agy-relay` MCP (`agy_dispatch`). The user asked for this route explicitly.
- Haiku reviews the diff against the brief; Sonnet for auth, permissions and money. Codex is not used here.
- Claude checks gate exit codes and commits.

## Next
- Queue: `.agents/queue.txt`.
- No app code before both pass: the load test (P05) and the owner's approval of the mockup (P0).

## Waiting on the owner
1. App name.
2. 20 real addresses in Minya al-Qamh to test Google Maps quality.
3. Whose money the courier float is, and who carries a refused delivery.
4. Partner share and the fee per zone.
5. Business accounts for Vodafone Cash and InstaPay, and the refund policy.
6. Legal review of medicine delivery.
