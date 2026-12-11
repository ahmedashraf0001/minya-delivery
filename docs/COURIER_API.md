# Courier API

Contract between the Worker and the courier app. Sign-in, errors, correlation id and idempotency follow the existing routes. Money is integer piastres. Every route needs a courier's bearer token; another role gets 403.

| Route | Request | Response |
|---|---|---|
| `POST /v1/shifts/start` | `{}` | the open shift |
| `POST /v1/shifts/end` | `{}` | the closed shift; refused while an order is active |
| `GET /v1/courier/current` | | `{"offer","order","shift"}`, each null when there is none; `shift` is `{"id","city_id","started_at"}` |
| `POST /v1/courier/uploads` | `{"order_id","kind":"price"\|"receipt","content_type","size_bytes"}` | `{"order_id","kind","path","upload_url","expires_at"}` |
| `POST /v1/orders/:id/commands` | exists | `accept_offer`, `decline_offer`, `arrive_at_source`, `enter_price`, `mark_purchased`, `start_delivery`, `arrive_at_customer`, `mark_delivered` |
| `GET /v1/realtime/:cityId` | WebSocket, see `REALTIME_PROTOCOL.md` | the courier sends `loc` frames |

## Offer

`offer` adds `purchase_lat`, `purchase_lng` (null when the customer named no shop) and `trip_distance_m`: shop to customer in a straight line, rounded to 100 m, null without a shop point. The customer's exact point is never part of an offer. The app shows distance, never the courier's earnings: the partner share is not agreed yet (`VISUAL_RULES.md`).

## Current order

`order` adds `address_lat`, `address_lng`, `purchase_lat`, `purchase_lng`. Buttons come from `allowed_actions`; the app never copies the state rules. The amount to collect is `amount_due_piastres`; the courier never chooses a payment case.

## Photos

- The courier asks for a slot at the shop only: state `at_source` or `price_pending`, own order. Otherwise 403 (`transition_not_allowed`) or 404 (`not_found`).
- `path` is `orders/<order_id>/<kind>-<random uuid>.<ext>`, `image/jpeg`, `image/png` or `image/webp`, at most 2 MB.
- At most 6 slots per order and 30 per courier in 24 hours, then 429.
- The app sends the path as `price_attachment_path` with `enter_price` (optional) or `receipt_attachment_path` with `mark_purchased` (required). A path under this order that is not in storage is refused with 422 `guard_failed:attachment_missing` before the database is asked.
