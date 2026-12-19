# Order states

Single source for allowed transitions. Postgres enforces this table; clients render `allowed_actions` from the API and never copy these rules.

## Transitions

| From | To | Actor | Condition |
|---|---|---|---|
| (new) | `submitted` | customer, admin | phone verified, inside the service zone, customer not blocked |
| `submitted` | `approved` | system | `auto_approve`, in the same transaction as a customer's create when the city has `auto_dispatch`; budget becomes the customer's own limit |
| `submitted` | `in_review` | admin | |
| `in_review` | `approved` | admin | zone fee and budget set |
| `in_review` | `unavailable` | admin | reason required |
| `approved` | `offered` | admin, system | prepaid order: payment is `confirmed`; courier is on shift and free. The system offers only automatic orders, to the nearest free courier |
| `approved` | `unavailable` | system | `give_up`, reason `no_courier`: an automatic order nobody accepted within `dispatch_give_up_seconds` of its approval or reassignment |
| `offered` | `accepted` | courier | it is the offered courier and the offer is not expired |
| `offered` | `approved` | courier, system | courier declined, or the offer expired (default 45 s) |
| `accepted` | `at_source` | courier | |
| `accepted`, `at_source` | `approved` | admin | reassignment, reason required |
| `at_source` | `price_pending` | courier | actual price entered |
| `price_pending` | `purchased` | courier | the current price was approved (by the customer, or recorded by the courier); receipt photo attached |
| `price_pending` | `cancelled` | customer, courier | `reject_price`, reason `price_refused`. The courier records the customer's no and sends `{"by":"phone"}` or `{"by":"whatsapp"}` |
| `at_source`, `price_pending` | `unavailable` | admin | item not found, reason required |
| `at_source`, `price_pending` | `unavailable` | courier | `close_unavailable`, reason `shop_closed` or `item_missing`, optional `note`. A flag of the same kind is stored. No fine; the customer gets a push |
| `purchased` | `on_the_way` | courier | |
| `on_the_way` | `arrived` | courier | |
| `arrived` | `delivered` | courier | amount due recorded as collected |
| `arrived` | `refused` | admin | customer refused, reason required |
| `on_the_way`, `arrived` | `failed` | admin | reason required |
| any state before `purchased` | `cancelled` | customer, admin | customer may not cancel an order that is already purchased |
| `purchased`, `on_the_way`, `arrived` | `cancelled` | admin | reason required |

Terminal: `delivered`, `cancelled`, `unavailable`, `refused`, `failed`.

## Actions that keep the state

| Action | State | Actor | Effect |
|---|---|---|---|
| `ask_clarification` | `in_review` | admin | stores the question, sets `needs_clarification` |
| `answer_clarification` | `in_review` | customer | stores the answer, clears the flag |
| `enter_price` again | `price_pending` | courier | replaces the price, drops an earlier approval |
| `approve_price` | `price_pending` | customer, courier | the entered price becomes the approved price; the courier records an answer given outside the app with `{"by":"phone"}` or `{"by":"whatsapp"}` |

Courier-flow actions (migration `20261219000001`). Each raises the version and writes an event and an outbox row; the state stays.

| Action | In states | Actor | Payload and effect |
|---|---|---|---|
| `report_problem` | `accepted` … `arrived` | courier | `{kind, note?, photo_path?}`, kind one of `shop_closed`, `item_missing`, `bought_elsewhere`, `no_answer`, `no_receipt`, `address_changed`, `customer_absent`, `far_from_shop`, `other`. Stores a row in `app.order_flags` (the office sees it open) |
| `set_purchase_shop` | `accepted`, `at_source`, `price_pending` | courier | `{shop_id}` of an active shop of the town: sets `purchase_point`, `purchase_place_text` and `orders.shop_id`. 422 `guard_failed:shop_unavailable` otherwise. The customer is not told |
| `move_drop` | `purchased`, `on_the_way`, `arrived` | courier | `{lat,lng}` inside the town (422 `guard_failed:outside_city`). Sets `orders.drop_point`, keeps the first place in `original_drop_point`; the customer's saved address is not changed. Flag `address_changed`; the customer gets «المندوب عدّل مكان التسليم» |
| `report_not_received` | `delivered` | customer | `{note?}`, within 24 h of delivery, once (422 `guard_failed:too_late`, `guard_failed:already_reported`). Flag `not_received` |

Other changes in the same migration:
- `reject_price` by the courier also accepts `{"by":"no_answer"}`, only after the current price waited 5 minutes (422 `guard_failed:too_soon`), and never after the customer approved the current price (422 `guard_failed:price_answered`); flag `no_answer`.
- `mark_purchased` accepts `goods_photo_path` instead of `receipt_attachment_path` (one of the two, or an earlier receipt, is required). The photo is stored as the order's receipt and a `no_receipt` flag keeps its path.
- `arrive_at_source` accepts `{far_reason?, lat?, lng?}`; with `far_reason` a `far_from_shop` flag is stored with the position.
- `mark_delivered` accepts `{lat?, lng?}`, saved as `delivered_point`; the push says «طلبك اتسلّم · لو مستلمتش بلّغنا».
- Flags are read and resolved by the office only (`GET /v1/admin/queue` rows carry `open_flags`; the timeline carries `flags`; `POST /v1/admin/flags/:id/resolve`). A flag never changes the state.

A customer who refuses the price uses `reject_price`. These actions raise the version and write an event like any transition.

## Paid cancels

A customer's `cancel` from `at_source` or `price_pending`, and every `reject_price`, is a paid cancel. Past `settings.free_paid_cancels_per_day` of them in a Cairo day (default 1), the order's delivery fee becomes a fine (`app.customer_fines`, `due`, then `paid` or `forgiven`). Cancelling earlier is always free. See `docs/AUTO_DISPATCH.md`.

## Clarification

`needs_clarification` is a flag on an `in_review` order, not a state. It is cleared by the customer's reply. `approved` is blocked while it is set.

## Payment states

Separate from the order state.

| From | To | Actor |
|---|---|---|
| `unpaid` | `awaiting_confirmation` | customer submits a transfer reference |
| `unpaid` | `expired` | system, after 15 min |
| `awaiting_confirmation` | `confirmed` | admin, after seeing the money in the company account |
| `awaiting_confirmation` | `rejected` | admin, reason required |
| `confirmed` | `partially_refunded`, `refunded` | admin |

- A transfer that arrives after `expired` is recorded by an admin and either confirmed or refunded. It is never ignored.
- Cash orders stay `unpaid` until `delivered`, where collection is a ledger entry.
- A transfer reference is unique per payment method.

## Every command

Carries `idempotency_key` (UUID) and `expected_version`. The state change, its `order_events` row, its ledger entries and its `outbox` row commit in one transaction. A repeated key returns the stored result. An outdated version returns a conflict with the current order.
