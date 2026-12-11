# Courier API

Contract between the Worker and the courier app. Sign-in, errors, correlation id and idempotency follow the customer routes (`docs/CUSTOMER_API.md`). Money is integer piastres. Every route needs a courier's bearer token.

| Route | Request | Response |
|---|---|---|
| `POST /v1/shifts/start` | `{}` | the open shift. Already open: 422 `guard_failed:shift_already_open`; inactive courier: 422 `guard_failed:courier_inactive`. |
| `POST /v1/shifts/end` | `{}` | the closed shift. None open: 422 `guard_failed:no_open_shift`. |
| `GET /v1/courier/current` | | `{"offer": <api.courier_current_offer row or null>, "order": <api.courier_current_order row or null>}` |
| `POST /v1/orders/:id/commands` | exists | the courier actions of `docs/ORDER_STATES.md`; payload keys per action are fixed by `api.order_command` |
| `POST /v1/orders/:id/uploads` | `{"content_type","size_bytes"}` | `{"order_id","path","upload_url","expires_at"}` |
| `POST /v1/realtime/ticket` | exists | courier socket, see `docs/REALTIME_PROTOCOL.md` |

## Photos

- `POST /v1/orders/:id/uploads` is for the assigned courier while the order is `at_source` or `price_pending`: the price photo (`enter_price` → `price_attachment_path`) and the receipt (`mark_purchased` → `receipt_attachment_path`, required).
- Another courier's order and an unknown order are both 404. Another state, or a role that is not courier, is 403.
- At most 10 slots per order, counted when they are handed out, used or not: then 429.
- `path` is `orders/<order_id>/<random uuid>.<ext>`; `image/jpeg`, `image/png`, `image/webp`, at most 2 MB.
