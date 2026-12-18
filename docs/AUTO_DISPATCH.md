# Automatic dispatch, price answer and cancel fines

Owner decisions of 2026-12-18, with the owner's later changes of the same day. This file is the contract between the server and the apps.

## Orders go straight to the nearest courier
- A customer's new order no longer waits for the office. In a city with `settings.auto_dispatch = true` (the default), `api.create_order` moves it at once from `submitted` to `approved` with the system action `auto_approve`. The budget is the customer's own limit (`effective_max_order_piastres`: first order or later), and the fee is the zone fee already copied at create.
- The Worker then offers it to the nearest free courier: active, on shift, and without an open offer or order. Distance is a straight line from the purchase point, else the delivery address (the rough point the courier is shown is that address on a grid). The position is the last one the city's live hub received; a free courier whose position the hub does not know (not connected) still gets offers, after those it knows.
- On decline or expiry (`settings.offer_timeout_seconds`) the next nearest courier gets it. A courier who declined or let it expire is skipped until every free courier has had a turn; then the round starts again.
- After `settings.dispatch_give_up_seconds` (default 600) without an accepted offer, the system moves the order to `unavailable` with reason `no_courier`. The clock starts at the approval and starts again at a reassignment; a declined or expired offer does not restart it. The customer gets a push and `GET /v1/orders/:id` carries `reason: "no_courier"`.
- How it runs: the city's live hub (a Durable Object) keeps the waiting order ids. A new automatic order, or an order a command sends back to `approved` (a reassignment), is handed to the hub at once; the minute job also hands it every waiting automatic order (`api.pending_auto_orders`), so a restarted hub forgets nothing. While orders wait the hub looks every 3 seconds: it expires stale offers, then offers each `approved` order to the best ranked courier or gives it up when its time is up. A courier who starts a shift or becomes free is picked up on the next look.
- The office keeps every older action: it can still cancel, reassign, or offer by hand. An admin-created order and an order in a city with `auto_dispatch = false` follow the old path.

New state rows (actor `system`): `submitted --auto_approve--> approved`, `approved --offer--> offered`, `approved --give_up--> unavailable` (reason `no_courier`).

## The price
- At the shop the courier enters the price (`enter_price`, as today) and contacts the customer (call, the in-app chat or WhatsApp).
- Nothing is bought before the customer agrees: `mark_purchased` is refused with 422 `guard_failed:price_not_approved` until the current price is approved, whatever the budget. A new `enter_price` drops an earlier approval, so a changed price needs a new one. `allowed_actions` lists `mark_purchased` only once the price is approved.
- The customer answers in the app: `approve_price` (as today) or the new `reject_price`.
- The courier may record an answer given outside the app with the same two actions; the payload then carries `{"by":"phone"}` or `{"by":"whatsapp"}` (anything else, or no `by`, is 400 `invalid_payload:by`; the customer may not send `by`). The order history keeps who recorded it and how, for the office's end-of-day review.
- `reject_price` moves `price_pending` to `cancelled` with reason `price_refused`.

## Paid cancels and fines
- A paid cancel is: the customer's `cancel` while the order is `at_source` or `price_pending`, or `reject_price` by either side. Cancelling before the courier reaches the shop stays free.
- Each city allows `settings.free_paid_cancels_per_day` (default 1) paid cancels per customer per Cairo day. From the next one on, the order's delivery fee becomes a fine in `app.customer_fines` (status `due`, `paid` or `forgiven`).
- The courier of that order collects the fine by any of the usual ways and records it: `POST /v1/courier/orders/:id/fine` → `{"status":"paid"}`. The courier reads the fines they still have to collect from `GET /v1/courier/fines`. The office can mark a fine `paid` or `forgiven`.
- A due fine does not block new orders by itself: the office decides what to do with a customer who does not pay. It can block a customer by hand (`profiles.blocked`); a blocked customer's `POST /v1/orders` answers 422 `guard_failed:blocked`.

## API additions
| Route | Body | Answer |
|---|---|---|
| `POST /v1/orders/:id/commands` | `reject_price` `{}`, customer | the order, `cancelled` |
| `POST /v1/orders/:id/commands` | `approve_price` / `reject_price` `{"by":"phone"}` or `{"by":"whatsapp"}`, the order's courier | as above |
| `POST /v1/orders/:id/commands` | `mark_purchased` before the current price is approved | 422 `guard_failed:price_not_approved` |
| `POST /v1/orders/:id/commands` (any) | | the answer also carries `city_id`, and `fine` (`null` or `{"amount_piastres","status"}`) when the action made one |
| `POST /v1/orders` | | in an auto city: `approved`, version 2, `city_id` in the answer |
| `GET /v1/orders/:id` | | adds `cancel_costs_fee` (true when a cancel or refusal now would make a fine), `fine`: `null` or `{"amount_piastres","status"}`, and `reason` (of the latest change, e.g. `no_courier`, `price_refused`) |
| `GET /v1/me/fines` | | `{"due":[{"order_id","amount_piastres","created_at"}]}` |
| `GET /v1/courier/current` | | the order gains `fine`: `null` or `{"amount_piastres","status"}` |
| `GET /v1/courier/fines` | | `{"due":[{"order_id","amount_piastres","customer_name","customer_phone","created_at"}]}`: due fines on orders this courier carried |
| `POST /v1/courier/orders/:id/fine` | `{}` | `{"status":"paid"}`; only the order's courier (else 404), only a `due` fine (else 422 `guard_failed:fine_not_due`) |
| `GET /v1/admin/fines` | `?status=due\|paid\|forgiven\|all` | `{"fines":[{"id","order_id","customer_id","customer_name","customer_phone","customer_blocked","courier_name","amount_piastres","status","created_at","settled_at","settled_role"}]}`, the admin's city, newest first |
| `GET /v1/admin/orders/:id/timeline` | | `order` gains `customer_id`, `customer_blocked`, `fine` (`null` or `{"id","amount_piastres","status"}`); each event gains `payload` |
| `POST /v1/admin/fines/:id` | `{"status":"paid"\|"forgiven"}` | the fine |
| `POST /v1/admin/customers/:id/block` | `{"blocked":true\|false}` | `{"blocked":...}` |

## Notices
- Customer: `give_up` → «مفيش مندوب فاضي دلوقتي». A paid cancel that made a fine → «عليك غرامة إلغاء» with the amount, whoever cancelled. An answer the courier recorded → a short confirmation. `auto_approve` and the system's offer send nothing.
- Courier: the offer push as before (`offer`, also when the system sends it). A customer's `reject_price` or paid cancel → «الزبون رفض السعر» / «الطلب اتلغى», with the amount to collect when there is a fine.

## As built
- The Worker calls service-role wrappers in the `api` schema (`api.dispatch_candidates`, `api.system_offer`, `api.system_give_up`, `api.pending_auto_orders`) over the `app` functions of the same names; nobody else may call them.
- An offer the system sends has no sender (`dispatch_offers.offered_by` is null) and its event has actor role `system`.
- The fine is counted from the order history: a customer's `cancel` from `at_source` or `price_pending` and every `reject_price` since Cairo midnight, before the current one.
