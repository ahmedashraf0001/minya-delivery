# Minya Delivery — Postgres Core (`supabase/`)

Local-only Supabase Postgres core enforcing identity, partner/courier dispatch, order state transitions, guards, optimistic concurrency, idempotency, transactional outbox, and Row-Level Security.

## Schemas

- `app`: all base tables, constraints, indexes, RLS policies (enabled + forced), and internal/service-role functions. Not exposed by PostgREST.
- `api`: only PostgREST-exposed schema. Exposes `security_invoker = true` views for reads and `SECURITY DEFINER` (`SET search_path = ''`) functions for writes.
- `extensions`: PostGIS (`postgis`), `uuid-ossp`.
- `anon` has no privileges on `api`, `app`, or `public`.

## Modules (`supabase/migrations/`)

1. `20261210000001_identity.sql` — extensions, schemas, privilege hardening, `app.cities`, `app.profiles`, auth insert trigger (`role = 'customer'` always) and confirmed-phone sync trigger.
2. `20261210000002_partners.sql` — `app.partners`, `app.partner_managers`, `app.couriers`, `app.shifts`, `app.zones`, `app.addresses`, `app.settings`, `api.create_address`.
3. `20261210000003_orders.sql` — immutable state helpers (`app.is_active_order_state`, `app.courier_can_see_customer`), `app.orders`, `app.order_attachments`, `app.order_events`, `app.order_transitions` (43 rows from `docs/ORDER_STATES.md`), `app.idempotency_keys`.
4. `20261210000004_dispatch.sql` — `app.dispatch_offers`, `api.start_shift`, `api.end_shift`, `app.order_allowed_actions`, and `api` views (`my_orders`, `courier_current_offer`, `courier_current_order`, `admin_order_queue`, `partner_couriers`).
5. `20261210000005_outbox.sql` — `app.outbox`, `api.create_order`, `api.order_command`, `api.realtime_access`, and service-role functions/wrappers (`claim_outbox`, `mark_outbox_delivered`, `fail_outbox`, `expire_offers`).
6. `20261210000006_admin_views.sql` — extends `api.admin_order_queue` with `address_lat`, `address_lng`, `purchase_lat`, `purchase_lng` and adds admin-only `api.admin_couriers` view (`security_invoker = true`, active couriers in the admin's city).
7. `20261210000007_me_view.sql` — adds `api.me` view (`security_invoker = true`, own row only) returning `role`, `name`, and `city_id` for any authenticated caller (`anon` denied).
8. `20261211000001_customer_api.sql` — adds `app.settings.courier_speed_kmh`, private `order-photos` storage bucket, single-source `app.find_active_zone`, Customer API RPCs (`api.customer_service`, `api.check_service_zone`, `api.list_customer_addresses`, `api.prepare_order_upload`), `app.pending_order_uploads` quotas (10/order, 30/user), updated `api.order_detail` (`address_point`, `purchase_point`, `photo_items`), customer/admin attachment count caps (3/10), and service-role `api.list_orphan_order_photos`.
9. `20261211000002_admin_offer_expiry.sql` — adds `offer_expires_at` to `api.admin_order_queue` (end of the pending offer, otherwise null).

## Error Codes and SQLSTATEs

Every command raises stable error messages with a dedicated SQLSTATE in class `PT` or `P0`:

| Error Message | SQLSTATE | Detail / Notes |
|---|---|---|
| `invalid_payload:<key>` | `PT400` | Unknown key, wrong JSON type, missing required payload key, or invalid argument value. |
| `unauthenticated` | `PT401` | Caller has no `auth.uid()` or no `app.profiles` row. |
| `transition_not_allowed` | `PT403` | `(from_state, action, actor_role)` not in `app.order_transitions`, or role not permitted for command. |
| `not_found` | `PT404` | Entity does not exist or caller is not allowed to see it (prevents existence/version leaks). |
| `version_conflict` | `PT409` | `DETAIL` carries JSON: `{"current_version": <int>, "current_state": "<state>"}`. |
| `idempotency_mismatch` | `P0409` | `(user_id, idempotency_key)` was already used with different arguments. |
| `guard_failed:<name>` | `PT422` | Business guard failed (see list below). |
| `rate_limited` | `PT429` | Pending upload quota exceeded (max 10 waiting files per order id, 30 per user). |

### `guard_failed:<name>` Codes

- `guard_failed:phone_not_verified` — Customer's `auth.users.phone_confirmed_at` is NULL or `app.profiles.phone` is empty/NULL on `create_order`.
- `guard_failed:outside_zone` — Delivery address point is not covered by any active zone in the city.
- `guard_failed:budget_exceeds_max` — `budget_piastres > settings.max_order_piastres`.
- `guard_failed:budget_exceeds_first_order_max` — `budget_piastres > settings.first_order_max_piastres` when customer has no delivered order.
- `guard_failed:payment_method_disabled` — `payment_method` not in `settings.enabled_payment_methods`.
- `guard_failed:clarification_open` — `approve` blocked while `needs_clarification = true`.
- `guard_failed:no_clarification_open` — `answer_clarification` when `needs_clarification = false`.
- `guard_failed:order_limit_missing` — `settings_snapshot` is missing a valid positive `effective_max_order_piastres` during `order_command`.
- `guard_failed:above_order_limit` — `approve` budget or `enter_price` quoted price exceeds the per-order `settings_snapshot.effective_max_order_piastres`.
- `guard_failed:payment_not_confirmed` — `offer` on a non-cash order while `payment_state <> 'confirmed'`.
- `guard_failed:prepaid_not_available` — `offer` (or `mark_purchased`) on a non-cash order before phase 4 prepaid support is enabled.
- `guard_failed:courier_inactive` — Target courier missing, wrong city, or `active = false`.
- `guard_failed:courier_off_shift` — Target courier does not have an open shift (`ended_at IS NULL`).
- `guard_failed:courier_busy` — Target courier already holds an active/offered order (also enforced by partial unique index `ux_orders_one_active_per_courier`).
- `guard_failed:offer_expired` — `accept_offer` after `dispatch_offers.expires_at <= now()`.
- `guard_failed:reason_required` — Transition has `reason_required = true` and `reason` is missing or blank.
- `guard_failed:price_missing` — `approve_price` when `quoted_price_piastres IS NULL`.
- `guard_failed:price_not_approved` — `mark_purchased` when `quoted_price_piastres > budget_piastres` and `approved_price_piastres IS DISTINCT FROM quoted_price_piastres`.
- `guard_failed:receipt_required` — `mark_purchased` without a `'receipt'` attachment.
- `guard_failed:collected_amount_mismatch` — `mark_delivered` when `collected_piastres <> amount_due_piastres`.
- `guard_failed:shift_already_open` — `start_shift` when courier already has an open shift.
- `guard_failed:no_open_shift` — `end_shift` when courier has no open shift.
- `guard_failed:active_order_held` — `end_shift` refused while courier holds an active/offered order.

## `allowed_actions` Semantics

`app.order_allowed_actions` computes candidate actions from `app.order_transitions`, caller role, ownership, clarification/price flags, payment confirmation, and pending offer expiry (`accept_offer` is omitted once `dispatch_offers.expires_at <= now()`).

**Note:** `allowed_actions` is a UI/API affordance filter, not a guarantee that execution will succeed — other runtime guards (such as missing receipt photo, missing reason, courier shift/availability, per-order price limits, or phase-4 prepaid availability) may still refuse a listed action when `api.order_command` executes.

## Lock Ordering

Every multi-row lock follows the strict global order: `app.orders` → `app.dispatch_offers` → `app.couriers` → `app.shifts`.

## Operational Contracts

- **Deterministic Order ID (`api.create_order`)**: `orders.id` is always `extensions.uuid_generate_v5(auth.uid(), p_idempotency_key::text)` (there is no `p_order_id` argument). A client can compute the order ID before uploading attachment files to `orders/<order_id>/...` without being able to name another user's order. An admin creating an order for a customer uses the admin's own `auth.uid()` as the UUIDv5 namespace.
- **Customer Event Version Gaps**: A customer's visible `app.order_events` versions can have gaps because `offer`, `decline_offer`, and `expire_offer` events are hidden by RLS (`order_events_select_customer`).
- **Active Order States & Index Rebuild**: `app.is_active_order_state` is used directly in the predicate of partial unique index `ux_orders_one_active_per_courier`. Changing `app.is_active_order_state` requires rebuilding (`REINDEX` or drop/recreate) `ux_orders_one_active_per_courier`.
- **Service-Role Worker Wrappers**: `api.claim_outbox(p_limit)`, `api.mark_outbox_delivered(p_ids)`, `api.fail_outbox(p_id, p_error)`, and `api.expire_offers()` are thin `SECURITY DEFINER` wrappers executable by `service_role` only (`authenticated` and `anon` receive permission denied). `fail_outbox` stores a short `last_error` (<= 500 chars) without modifying `available_at`.
- **Realtime Access (`api.realtime_access`)**: Returns one row `(role, city_id, courier_id, order_id)` for the calling user: customer (must pass `p_order_id`, own it, and state in `accepted..arrived`), active courier with an open shift, or admin (their city); partner managers and ineligible callers receive `not_found`.

## Local vs Hosted Configuration (`supabase/config.jsonc`)

`supabase/config.jsonc` is for **local development and testing only**. **Never run `supabase config push`** with this file.

The hosted Supabase project must be configured separately with:

- **HTTPS Send-SMS hook address**: `https://<worker-host>/v1/hooks/send-sms` (not `http://host.docker.internal:...`).
- **Dedicated Send-SMS hook secret**: its own random `v1,whsec_<base64>` secret (never reused from local or any other service).
- **No Twilio block**: remove the local-only `auth.sms.twilio` workaround block (required locally only because Supabase CLI otherwise logs `no SMS provider is enabled. Disabling phone login`).
- **CAPTCHA enabled before sign-up opens**: turn on Turnstile or hCaptcha under Auth CAPTCHA settings before opening public sign-up.
- **Real `site_url` and `additional_redirect_urls`**: production origins instead of `http://127.0.0.1:3000`.
- **Default `max_frequency`**: restore the default email/SMS `max_frequency` (not the local `1s` test override).

## Local Scripts

The `db:*` scripts invoke `supabase/scripts/run-local-db.mjs`, which automatically creates a random local `SEND_SMS_HOOK_SECRET` once in the gitignored file `supabase/.env.local` and passes it to Supabase CLI (and `edge/e2e/run.ts` reads the same file):

```bash
npm run db:start
npm run db:reset
npm run db:test
node supabase/scripts/run-local-db.mjs db lint --level warning --schema api,app
npm run db:stop
```
