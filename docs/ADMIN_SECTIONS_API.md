# Dashboard sections API

The reads and shop edits behind the dashboard's five sections (owner approved `design/dashboard-v3` on 2026-12-18): المباشر (the existing live page), الطلبات, المناديب, المحلات, الأرقام.

Every route needs an admin (`app.profiles.role = 'admin'`) and only sees the admin's city. An admin without a city gets 403 here (the older live views let such an admin see every city); give every admin a city. Turning a shop back on is an office override, even after a merge. Others get 403 `transition_not_allowed`, no token 401. Reads use the read limiter, edits the command limiter. Money is in piastres. Times are ISO strings (UTC). Days, hours and weekdays are Cairo time (`Africa/Cairo`).

`period` is `today`, `week` (the last 7 days including today), `month` (30 days) or `quarter` (90 days). Anything else is 400 `invalid_payload:period`.

## GET /v1/admin/orders

Query: `period` (default `today`), `state` = `all` (default) | `delivered` | `cancelled` | `refused` | `active`, `q` (optional, at most 80 characters, matches the request text, the customer's or courier's name, or the code), `before` (optional ISO time: the `created_at` of the last row already shown), `limit` (1 to 100, default 50).

```json
{
  "counts": {"all": 148, "delivered": 131, "cancelled": 9, "refused": 5, "active": 3},
  "orders": [{
    "id": "uuid", "code": "EE22F760",
    "request_text": "…", "customer_name": "سلمى", "courier_name": "كريم" ,
    "state": "delivered", "created_at": "…", "ended_at": "…" ,
    "minutes": 34, "amount_piastres": 13500, "end_reason": null
  }],
  "next_before": "…"
}
```
- `code` is the first 8 characters of the id in capitals, as the customer app shows it.
- `cancelled` covers `cancelled`, `unavailable` and `failed`; `refused` is `refused`; `active` every state before an end.
- `counts` ignore `state` and `before` but follow `period` and `q`.
- `minutes`: from created to ended, or to now while active. `ended_at` null while active.
- `amount_piastres`: collected, else amount due, else null.
- `end_reason`: for an ended order that was not delivered, the reason of the last event, else null. `courier_name` null when none.
- Newest first. `next_before` null when there is nothing older.

## GET /v1/admin/orders/:id/timeline

```json
{
  "order": {"id", "code", "state", "request_text", "purchase_place_text", "customer_id", "customer_name",
            "customer_phone", "customer_blocked", "courier_name", "address", "budget_piastres", "delivery_fee_piastres",
            "quoted_price_piastres", "approved_price_piastres", "amount_due_piastres", "collected_piastres",
            "payment_method", "created_at", "fine": null | {"id", "amount_piastres", "status"}},
  "events": [{"at", "action", "from_state", "to_state", "actor_role", "actor_name", "reason", "payload"}],
  "shop": {"id", "name"} ,
  "photos": [{"kind": "request" | "price" | "receipt", "url": "signed link, 1 hour"}]
}
```
- `events` oldest first. `payload` is what the command carried, e.g. `{"by":"phone"}` when the courier recorded the customer's answer to the price. System steps (`auto_approve`, `offer`, `expire_offer`, `give_up`) have `actor_role` `system` and no name. `shop` is where the courier said they bought, or null. `address` is street and landmark in one line.
- Another city's order or an unknown id: 404.

## GET /v1/admin/couriers/stats

Query: `period` (default `today`).

```json
{
  "summary": {"couriers": 12, "on_shift": 7, "free": 2, "avg_accept_seconds": 126, "accept_ratio": 0.86, "collected_piastres": 324000},
  "couriers": [{
    "courier_id": "uuid", "name": "كريم", "state": "busy" | "free" | "off",
    "delivered": 14, "avg_delivery_minutes": 29, "offers": 16, "offers_accepted": 15,
    "fees_piastres": 21000, "collected_piastres": 64000
  }]
}
```
- `state`: `busy` with an active order, `free` on shift without one, `off` without an open shift.
- Offers are `app.dispatch_offers` created in the period; `avg_accept_seconds` is from offer to accept for accepted ones; `accept_ratio` is accepted over answered (accepted, declined, expired). Null when there were none.
- `delivered`, `avg_delivery_minutes` (created to delivered), `fees_piastres` (delivery fees of delivered orders) and `collected_piastres` count orders delivered in the period.
- There are no settlements yet, so the dashboard says «حصّل» (collected in the period), not «معاه».
- Active couriers of the city only; on shift first, then by name.

## GET /v1/admin/shops

Query: `filter` = `all` (default) | `unconfirmed` | `new` (made in the last 7 days), `q` (optional name search, normalized Arabic).

```json
{
  "counts": {"all": 212, "unconfirmed": 14, "new": 6},
  "shops": [{
    "id", "name", "category", "lat", "lng", "source": "person" | "purchase" | "open_data",
    "confirmed": true, "active": true, "purchases": 41, "also_sells": ["bakery"],
    "added_by_name": "كريم" , "created_at", "last_purchase_at"
  }]
}
```
- Active shops only, most purchases first, then newest. At most 2000. `added_by_name` null for open data.

## PATCH /v1/admin/shops/:id

Body: any of `name` (2 to 80), `category`, `lat` + `lng` (together, inside the city), `confirmed` (boolean), `active` (boolean). Answers the shop as in the list. Moving a shop sets its `origin_point` too and makes it `source = person`, confirmed: a person's placement is the new truth, and purchases no longer move it. 404 for another city's shop.

## POST /v1/admin/shops/:id/merge

Body: `{"into": "<shop id>"}`. The purchases of `:id` move to `into`, `:id` is turned off, and `into` learns again (`app.learn_shop`). Both must be active shops of the admin's city and different: else 404 or 400 `invalid_payload:into`. Answers the kept shop.

## GET /v1/admin/numbers

Query: `period` = `week` (default) | `month` | `quarter`.

```json
{
  "totals":   {"orders": 1042, "delivered": 969, "delivered_ratio": 0.93, "avg_minutes": 31, "fees_piastres": 1563000},
  "previous": {"orders": 883,  "delivered": 803, "delivered_ratio": 0.91, "avg_minutes": 29, "fees_piastres": 1290000},
  "per_day": [{"day": "2026-12-04", "orders": 52}],
  "stages": [{"stage": "review", "minutes": 3}, {"stage": "to_accept", "minutes": 2}, {"stage": "to_shop", "minutes": 8},
             {"stage": "buying", "minutes": 9}, {"stage": "to_customer", "minutes": 9}],
  "dearer_ratio": 0.41,
  "by_hour": [{"weekday": 6, "hour": 19, "orders": 12}],
  "not_completed": [{"reason": "customer_cancelled", "orders": 31}]
}
```
- `previous` is the same length of time just before. `per_day` has every day of the period, zeros included (for `quarter`, still one row a day).
- `avg_minutes`: created to delivered, delivered orders only.
- Stages are averages over delivered orders, from `app.order_events`: `review` created → approved, `to_accept` approved → accepted, `to_shop` accepted → at_source, `buying` at_source → purchased, `to_customer` purchased → delivered. Null minutes when no order had both ends.
- `dearer_ratio`: of delivered orders, the share whose quoted price was above the budget.
- `by_hour`: orders created per Cairo weekday (0 Sunday … 6 Saturday) and hour, only cells above zero.
- `not_completed` reasons: `customer_cancelled` (cancelled by the customer before the price), `over_budget` (cancelled by the customer while the price waited), `office_cancelled` (cancelled by an admin), `unavailable`, `refused`, `failed`. Most first, zeros left out.

## As built

- Times are UTC text with microseconds (`2026-12-18T10:00:00.123456Z`), so `next_before` can be sent back as `before` without losing a digit.
- A bad query value is 400 `invalid_payload:<name>` with the parameter's name (`period`, `state`, `q`, `before`, `limit`, `filter`); an unknown or repeated parameter is 400 `invalid_payload:query`. A bad PATCH body is 400 `invalid_payload:body` (empty, unknown key, only one of `lat` and `lng`), a bad merge body is 400 `invalid_payload:into`.
- Ratios (`delivered_ratio`, `dearer_ratio`, `accept_ratio`) have three decimals. `avg_minutes` and `avg_accept_seconds` are whole numbers. Stage `minutes` have one decimal.
- A courier with an active order is `busy` even if the shift has ended. `summary.on_shift` counts open shifts.
- `GET /v1/admin/shops` counts follow `q` (not `filter`), like the order counts. An edit can also turn a shop on again (`active: true`).
- Moving a shop sets `point` and `origin_point` and leaves `source` as it was. Purchases within 200 m of the new origin may still nudge a shop that is not `person`; the dashboard should not rely on a moved shop staying put.
- The database function returns photo storage paths; the Worker swaps each for a signed link (1 hour) and leaves out a photo whose file is gone.
- CORS preflight now allows `PATCH`.

## GET /v1/admin/fines

`?status=due` (default), `paid`, `forgiven` or `all`; anything else 400 `invalid_payload:status`.

```json
{"fines": [{"id", "order_id", "customer_id", "customer_name", "customer_phone", "customer_blocked", "courier_name",
            "amount_piastres", "status", "created_at", "settled_at", "settled_role"}]}
```
Newest first, the admin's city only. `settled_role` is `courier` (collected) or `admin`.

## POST /v1/admin/fines/:id

`{"status":"paid"|"forgiven"}` → the fine as listed above. Only a `due` fine: else 422 `guard_failed:fine_not_due`. Another city's fine or an unknown id: 404. A bad body: 400 `invalid_payload:status`.

## POST /v1/admin/customers/:id/block

`{"blocked":true|false}` → `{"blocked":...}`. A blocked customer's `POST /v1/orders` is 422 `guard_failed:blocked`. The customer must belong to the admin's city (their profile's city, or any order there): else 404. A bad body: 400 `invalid_payload:blocked`.

## Day count («الجرد»)

Owner decisions of 2026-12-18; the approved look is `design/dashboard-v4`. Migration `20261218000004_day_count.sql`.

- The courier buys with their own money and collects the price and the delivery fee from the customer. What a courier owes the office for a day is the office's share of the fees of their delivered orders, plus the fines they collected on that day's orders: fines are the office's money. `owed_piastres = office_share_piastres + fines_collected_piastres`.
- The day is the Cairo calendar day the order was created. A day after today is 400 `invalid_payload:day`.
- The office's share of a delivery fee: a city default and optional per-courier overrides, each `percent` (0 to 100, two decimals at most, rounded to whole piastres, half up), `fixed` (whole piastres per order, never more than the fee) or `none`. Every city starts with `none`. When an order is created it keeps the rules in force (`app.orders.office_share_rule`, set by a trigger and never changed after), and the count uses the override of the courier who carried it, else the city default. A change counts only for orders created after it. Orders created before the migration have no kept rule and count with `none`, the city default at the time of the migration.
- Closing the day only saves a report: who, when, the totals and the per-courier rows. It locks nothing and carries nothing over; closing again replaces the saved report.

### GET /v1/admin/day-count

Query: `day` = `YYYY-MM-DD` (optional, today when left out). Read limiter.

```json
{
  "day": "2026-12-18", "today": true,
  "totals": {"orders": 40, "delivered": 31, "cancelled": 5, "no_courier": 2, "open": 1,
             "bought_piastres": 456000, "collected_piastres": 520000, "fees_piastres": 64000,
             "office_share_piastres": 12500, "fines_paid_piastres": 2500, "fines_due_piastres": 2000,
             "fines_collected_piastres": 2500, "owed_piastres": 15000},
  "couriers": [{
    "courier_id": "uuid", "name": "كريم", "rule": {"mode": "percent", "value": 20, "own": false},
    "delivered": 9, "bought_piastres": 0, "collected_piastres": 0, "fees_piastres": 0,
    "office_share_piastres": 0, "fines_collected_piastres": 0, "owed_piastres": 0,
    "orders": [{"id", "code", "created_at", "state", "kind", "customer_name", "price_piastres", "fee_piastres",
                "office_share_piastres", "price_by", "paid_cancel", "has_receipt",
                "fine": null | {"id", "amount_piastres", "status", "settled_role"}}]
  }],
  "review": [{"group": "price_by_phone", "items": [{
    "order_id", "code", "created_at", "customer_name", "courier_name", "state", "amount_piastres", "by",
    "paid_cancel", "end_actor", "fine": null | {"id", "amount_piastres", "status", "settled_role"}, "done": false
  }]}],
  "share": {"city_name": "منيا القمح", "city": {"mode": "percent", "value": 20, "updated_at": "…"},
            "overrides": [{"courier_id", "name", "mode", "value", "updated_at"}],
            "couriers": [{"id", "name"}]},
  "report": null | {"closed_at": "…", "closed_by_name": "هبة"}
}
```
- `kind` of an order: `delivered`; `open` (still running); `price_refused` (the customer said no to the price); `cancelled_at_shop` (cancelled once the courier had reached the shop); `cancelled_early` (cancelled before, free); `no_courier` (nobody accepted); `ended` (item not found, refused at the door, failed). `totals.cancelled` counts `price_refused`, `cancelled_at_shop`, `cancelled_early` and `ended`.
- `bought_piastres` sums the approved price (else the quoted one) of delivered orders, `collected_piastres` what the courier recorded as collected, `fees_piastres` their delivery fees.
- `fines_paid_piastres` and `fines_due_piastres` are the fines on the day's orders, `paid` (by anyone) and `due`. Only fines the courier recorded as collected (`settled_role` `courier`) count in what the courier owes; a fine the office marked paid does not.
- `couriers`: one row for each courier who carried an order of the day, by name; `rule` is the share that applies to their new orders now (`own` when it is an override). Each row's orders are oldest first.
- `review` always has the six groups in this order: `price_by_phone` (the courier recorded the customer's yes by phone or WhatsApp; `by` says which, amount is the price), `price_refused` (amount is the price; `by` when the courier recorded the no), `cancelled_at_shop` (amount is the fine, null when the cancel was free; `paid_cancel` true for the customer's own cancel), `fine_due` (fines still due on the day's orders; settle with `POST /v1/admin/fines/:id`), `open` (orders still running), `no_receipt` (delivered without a receipt photo; amount is the price). `done` is the «اتراجع» tick.
- `share.couriers` lists the city's active couriers, to pick one for an override.

### POST /v1/admin/day-count/close

Body `{"day": "YYYY-MM-DD"}`. Saves the count of that day as its report and answers the report as `GET /v1/admin/day-report` does inside `report`. A bad body: 400 `invalid_payload:day`.

### GET /v1/admin/day-report

Query: `day` (required). Answers `{"report": null}` when the day was never closed, else `{"report": {"day", "closed_at", "closed_by_name", "totals", "couriers"}}` with `totals` and `couriers` as they were when the day was closed.

### POST /v1/admin/share

Body `{"mode": "percent" | "fixed" | "none" | "city", "value"?: number, "courier_id"?: "uuid"}`. Without `courier_id` it sets the city default; with one, that courier's override; `city` (only with a courier) removes the override. `percent` needs `value` 0 to 100 with two decimals at most, `fixed` a whole number of piastres (0 to 100,000,000); `none` and `city` take no value. A bad body: 400 `invalid_payload:body`; the database refuses the same with `invalid_payload:mode` or `invalid_payload:value`. A courier of another city: 404. Answers `share` as in the day count.

### POST /v1/admin/review-tick

Body `{"order_id": "uuid", "group": "<review group>", "done": true | false}` → the same three fields. The tick is kept per order and group until it is taken off. Another city's order: 404. A bad body: 400 `invalid_payload:body`.
