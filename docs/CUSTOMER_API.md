# Customer API

Contract between the Worker and the customer app. Sign-in, errors, correlation id and idempotency follow the existing routes. Money is integer piastres. Points are `{"lat": number, "lng": number}`. Every route needs a customer's bearer token; another role gets 403. Positions never go in a URL.

| Route | Request | Response |
|---|---|---|
| `GET /v1/service` | | `{"city_id","city_name","payment_methods":[...],"max_budget_piastres","courier_speed_kmh"}`. `max_budget_piastres` is this customer's own limit (first order or later). One active city for now; none is 404 `not_found`. |
| `POST /v1/service/check` | `{"city_id","lat","lng"}` | `{"inside":true,"zone_name","delivery_fee_piastres"}` or `{"inside":false}`. Same zone rule as `create_order`. |
| `GET /v1/addresses` | | `{"addresses":[{"id","street","landmark","point","zone_name","delivery_fee_piastres"}]}`, last used first, at most 20. Outside every active zone: `zone_name` and `delivery_fee_piastres` are null. |
| `POST /v1/addresses` | exists | unchanged |
| `POST /v1/uploads` | `{"idempotency_key","content_type","size_bytes"}` | `{"order_id","path","upload_url","expires_at"}` |
| `POST /v1/orders` | exists | in a city with `auto_dispatch` the answer is already `approved` (version 2), see `docs/AUTO_DISPATCH.md`. A customer the office blocked: 422 `guard_failed:blocked`. |
| `GET /v1/orders` | exists | unchanged |
| `GET /v1/orders/:id` | exists | adds `address_point`, `purchase_point` (null when not given) and `photos`: `[{"kind","url","expires_at"}]`, kind `request`, `price` or `receipt`, for the customer's own order. Also `cancel_costs_fee` (true when a cancel or a refused price now would make a fine), `fine` (`null` or `{"amount_piastres","status"}`) and `reason` (the reason written with the latest change, e.g. `no_courier` after the system gave up, `price_refused`). |
| `POST /v1/orders/:id/commands` | exists | `answer_clarification`, `approve_price`, `reject_price` (cancels, reason `price_refused`), `cancel` |
| `POST /v1/orders/:id/not-received` | `{"note"?}` (≤ 500) | the order, still `delivered`. Only the order's customer (else 404), only a delivered order (else 403 `transition_not_allowed`), within 24 h of delivery (422 `guard_failed:too_late`), once (422 `guard_failed:already_reported`). The office sees a `not_received` flag. `allowed_actions` lists `report_not_received` while this is possible |
| `GET /v1/me/fines` | | `{"due":[{"order_id","amount_piastres","created_at"}]}`: the customer's fines still due. A due fine does not stop new orders; the office decides. |
| `POST /v1/realtime/ticket` | exists, `{"orderId"}` | unchanged |
| `GET /v1/app` | no sign-in | `{"min_customer_version","min_courier_version","open_now","opens_at","open_minute","close_minute"}`. Hours are minutes from midnight in Cairo; null hours mean always open. Read with the service key, limited per address. |
| `POST /v1/orders/:id/rating` | `{"stars":1..5,"tags":["fast","polite","fair_price","problem"]}` | once per delivered order of the customer; again: 422 `guard_failed:already_rated`, before delivery: 422 `guard_failed:not_delivered` |
| `GET /v1/orders/:id/rating` | | `{"rating":null}` or `{"rating":{"stars","tags"}}` |
| `DELETE /v1/me` | | `{"deleted":true}`. Refused with 422 `guard_failed:order_open` while an order is open. Removes name, phone, unused addresses, device tokens and the sign-in; orders stay for the books with blank addresses. |

Pushes: when the courier enters the price the customer reads the whole amount, «السعر 185 ج + 30 توصيل = 215 ج»; a moved drop point says «المندوب عدّل مكان التسليم»; a delivery says «طلبك اتسلّم · لو مستلمتش بلّغنا». `reason` of an order the courier closed is `shop_closed` or `item_missing`. `address_point` is the courier's moved point when there is one.

New orders outside the opening hours are refused with 422 `guard_failed:service_closed`.

## Photos

- The order id is `uuid_v5(user id, idempotency key)`, so a photo can be uploaded before the order exists. `idempotency_key` is the key the app will send with `POST /v1/orders`.
- `path` is `orders/<order_id>/<random uuid>.<ext>`. The app sends the paths in `request_attachment_paths`, at most 3 from the app.
- `image/jpeg`, `image/png`, `image/webp`, at most 2 MB. The storage bucket enforces both too.
- The bucket is private. Nobody reads or writes it directly: upload and read use short-lived signed addresses made by the Worker.
- An upload for an order that already exists is refused with 409.

## What the app shows

- Only methods in `payment_methods` appear. Prepaid methods stay disabled in the city's settings until the transfer screens exist.
- Buttons come from `allowed_actions`. The app never copies the state rules.
- Minutes left are always written as an estimate: remaining street distance divided by `courier_speed_kmh`.

## When photo storage is down

Reading an order never fails because of photos: `photos` is empty and `photos_unavailable` is true.
