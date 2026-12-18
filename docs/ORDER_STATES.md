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
