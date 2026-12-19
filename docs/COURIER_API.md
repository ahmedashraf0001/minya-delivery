# Courier API

Contract between the Worker and the courier app. Sign-in, errors, correlation id and idempotency follow the customer routes (`docs/CUSTOMER_API.md`). Money is integer piastres. Every route needs a courier's bearer token.

| Route | Request | Response |
|---|---|---|
| `POST /v1/shifts/start` | `{}` | the open shift. Already open: 422 `guard_failed:shift_already_open`; inactive courier: 422 `guard_failed:courier_inactive`. |
| `POST /v1/shifts/end` | `{}` | the closed shift. None open: 422 `guard_failed:no_open_shift`. |
| `GET /v1/courier/current` | | `{"offer": <api.courier_current_offer row or null>, "order": <api.courier_current_order row or null>}`. The order row ends with `fine` (`null` or `{"amount_piastres","status"}`); an order with a fine is usually over already, so due fines are read from `GET /v1/courier/fines`. |
| `POST /v1/orders/:id/commands` | exists | the courier actions of `docs/ORDER_STATES.md`; payload keys per action are fixed by `api.order_command`. `approve_price` and `reject_price` record the customer's answer given outside the app and need `{"by":"phone"}` or `{"by":"whatsapp"}` (else 400 `invalid_payload:by`). `mark_purchased` needs the current price approved: 422 `guard_failed:price_not_approved`. |
| `POST /v1/orders/:id/commands` (courier-flow actions) | `report_problem` `{kind,note?,photo_path?}`; `close_unavailable` `{reason:"shop_closed"\|"item_missing",note?}` from `at_source`/`price_pending`, no fine; `set_purchase_shop` `{shop_id}`; `move_drop` `{lat,lng}` from `purchased` on; `arrive_at_source` `{far_reason?,lat?,lng?}`; `mark_delivered` `{collected_piastres,lat?,lng?}`; `mark_purchased` with `goods_photo_path` when there is no receipt; `reject_price` with `{"by":"no_answer"}` after 5 minutes (never once the customer approved the current price: 422 `guard_failed:price_answered`) | the order; rules in `docs/ORDER_STATES.md`. Errors: 400 `invalid_payload:kind\|reason\|photo_path\|goods_photo_path\|shop_id\|lat\|lng`, 422 `guard_failed:shop_unavailable\|outside_city\|too_soon\|price_answered\|receipt_required` |
| `GET /v1/courier/fines` | | `{"due":[{"order_id","amount_piastres","customer_name","customer_phone","created_at"}]}`: fines still due on orders this courier carried, oldest first. |
| `POST /v1/courier/orders/:id/fine` | `{}` | `{"status":"paid"}`: the courier collected the fine of an order they carried. Another courier's order or no fine: 404; a fine not `due`: 422 `guard_failed:fine_not_due`. |
| `POST /v1/orders/:id/uploads` | `{"content_type","size_bytes"}` | `{"order_id","path","upload_url","expires_at"}` |
| `POST /v1/realtime/ticket` | exists | courier socket, see `docs/REALTIME_PROTOCOL.md` |
| `GET /v1/courier/shops` | | `{"shops":[{"id","name","category","lat","lng","note"}]}`: the active shops of the courier's town |
| `POST /v1/courier/shops` | `{"name","category","lat","lng","note"?}` | 201 `{"id","created":true}`; the same name within 40 m: 200 `{"id","created":false}` |
| `GET /v1/courier/orders/:id/shops` | | where to buy what the offer or order asks for, see below |
| `POST /v1/courier/orders/:id/shop` | `{"shop_id","lat"?,"lng"?}` or `{"name","category"?,"lat","lng"}` | where the courier bought, see below: 201 `{"id","name","created":true}` for a new shop, else 200 |

## Photos

- `POST /v1/orders/:id/uploads` is for the assigned courier while the order is `at_source` or `price_pending`: the price photo (`enter_price` → `price_attachment_path`) and the receipt (`mark_purchased` → `receipt_attachment_path`, required).
- Another courier's order and an unknown order are both 404. Another state, or a role that is not courier, is 403.
- At most 10 slots per order, counted when they are handed out, used or not: then 429.
- `path` is `orders/<order_id>/<random uuid>.<ext>`; `image/jpeg`, `image/png`, `image/webp`, at most 2 MB.

## The offer on the map

`GET /v1/courier/current` adds to the offer:
- `rough_point` `{"lat","lng"}`: the door snapped to a 0.0015° grid (about 150 m). The exact door only once the order is accepted.
- `purchase_point`: the shop the customer chose on the map, if any (GeoJSON point, like the order's).
- `customer_first_name` and `customer_photo_url`. The order adds `customer_photo_url`.

The photo link is either a signed storage link (6 hours) to the customer's uploaded photo or their Google account picture (`*.googleusercontent.com` only). There is no photo after the customer removes it in حسابي. The database gives only these to the courier who is offered the order or carries it; the raw `customer_face` never leaves the Worker.

## Shops

- `app.shops` holds the places couriers buy from. Couriers add them standing at the shop (the app sends the courier's position), and the office can turn one off (`api.set_shop_active`).
- `source` says where a shop came from: `person` (a courier or the office added it), `purchase` (a courier named it after buying there), `open_data` (the Overture Maps import in `supabase/shops/`, CDLA-Permissive-2.0). Open-data shops and shops a courier named after buying start `confirmed = false`; a shop becomes confirmed once two different couriers bought there. There is no import from Google Maps: its terms forbid copying places.
- `category` is one of `bakery`, `pharmacy`, `grocery`, `produce`, `butcher`, `poultry`, `fish`, `restaurant`, `sweets`, `cafe`, `phones`, `hardware`, `auto_parts`, `stationery`, `clothes`, `home`, `other`.
- Refusals: 403 for a role that is not courier or admin, 422 `guard_failed:outside_city` for a point outside the town, 429 after 40 new shops by one person in 24 hours.

`GET /v1/courier/orders/:id/shops` answers
`{"order_id","source":"ai"|"keywords","needs":[{"category","label"}],"shops":[{"id","name","category","category_label","lat","lng","distance_m","reason","rank"}]}`, best first, at most 8.
- Distances are from the shop the customer named, else from the customer (the rough spot while offered).
- With `OPENROUTER_API_KEY` set, one model call per order reads the request and picks from the 60 nearest shops; the answer is cached 6 hours per order text and shop list. `OPENROUTER_MODEL` defaults to `openrouter/free`. A failed or slow call (12 s) falls back to the keyword reading, which needs no key: Egyptian Arabic words per kind, then a shop named in the request first, then the nearest of each kind.
- Free models on OpenRouter allow 20 requests a minute and 50 a day (1000 a day once the account has bought $10 of credit); failed calls count too.
- Another courier's order, an unknown order or a bad id: 404.
- What couriers taught counts: a shop's distance is divided by `(confirmed ? 1 : 0.6) × (1 + 0.35·log2(1 + min(purchases, 15)))` (at most 2.4 times nearer), so a shop bought from 6 times beats one about 75% nearer, and an unconfirmed one needs to be much nearer. A shop also counts for the kinds two different couriers bought there (`also_sells`). The reason says it: «فرن قريب، المناديب اشتروا منه 6 مرات», «… لسه محدش اشترى منه». The model sees the same facts in its list.

`POST /v1/courier/orders/:id/shop` («اشتريت منين؟», at the price or receipt step, never required)
- Only the order's courier, while it is `at_source`, `price_pending` or `purchased`. Sent again, it replaces the earlier answer.
- `shop_id`: a listed shop. With `lat`/`lng` (the courier's position) within 200 m of where the shop was first put (`origin_point`), the point counts toward where the shop really is: once two different couriers gave such points for a shop not added by a person, its point moves to the middle of its last 10 purchase points. It can never leave 200 m around its first place.
- `name` without `shop_id`: a shop with the same name (normalized Arabic) within 150 m is reused; otherwise a new, unconfirmed shop (`source = purchase`) is made at the courier's position. Its kind is the one sent, else what the request asks for, else `other`. Control characters and `|` become spaces; a name with fewer than two letters or digits is 400 `invalid_payload:name`. Changing the answer turns off a shop that only the earlier answer made.
- What was bought is read from the request (keyword reading).
- Refusals: 400 for a body that is neither form, 404 for another courier's order, 422 `guard_failed:outside_city`, 403 `transition_not_allowed` in another state, 429 after 40 new shops by one courier, or 300 named after purchases in the town, in 24 hours.

## Profile photos (customer and courier)

| Route | Request | Response |
|---|---|---|
| `POST /v1/me/avatar/upload` | `{"content_type":"image/jpeg"\|"image/webp","size_bytes"}` (≤ 1 MB) | `{"path":"avatars/<user>/<uuid>.jpg","upload_url","expires_at"}`; PUT the bytes to `upload_url` |
| `PUT /v1/me/avatar` | `{"path"}` after the upload, or `{"path":null}` to remove | `{"avatar_path","avatar_url"}`. A path not uploaded yet: 422 `guard_failed:photo_not_uploaded`. The replaced file is deleted. |
| `GET /v1/me/avatar` | | `{"avatar_url","source":"uploaded"\|"google"\|"none"}`: exactly what couriers see |

Removing the photo also stops the Google picture from showing (`app.profiles.photo_hidden`); a new upload shows again. The app sends a 512 px centred square at JPEG quality 88 (usually 40–90 KB).
