# Realtime protocol v1

Contract between the `CityHub` Durable Object and its clients. Locations never touch Postgres. Losing a location frame is acceptable; losing an order event is not, so order events are only hints and the client refetches the order over HTTPS.

## Connection

- `GET /v1/realtime/:cityId` with `Upgrade: websocket`.
- Header `Sec-WebSocket-Protocol: minya.v1, <ticket>`. The server selects `minya.v1`. The ticket never goes in the URL.
- The Worker verifies the ticket before it reaches the hub. One hub per city: `idFromName(cityId)`.

### Ticket

`base64url(payloadJson) + "." + base64url(HMAC-SHA256(payloadPart, TICKET_SECRET))`

| Field | Type | Meaning |
|---|---|---|
| `role` | `"courier" \| "admin" \| "customer"` | |
| `sub` | string, 1 to 128 characters | user id |
| `city` | string, 1 to 64 characters | must equal `:cityId` |
| `courierId` | string, 1 to 128 characters, customer only | the one courier this customer may see |
| `orderId` | string, customer only | |
| `dev` | string, 1 to 128 characters, admin only, optional | device id; replaces an older socket with the same `sub` and `dev` |
| `exp` | unix seconds | latest moment to connect (issued with 60 s) |
| `sessionExp` | unix seconds | latest moment the socket may stay open |

Rejections happen before the upgrade: 401 for a missing, malformed, badly signed or expired ticket; 403 for a city mismatch; 426 without an upgrade header.

## Encoding

JSON text frames. Coordinates are integers: degrees × 1e6. Timestamps are unix milliseconds.

`Point = [dt, lat, lng, bearing, speed, accuracy]`: `dt` ms offset from the frame's `ts`, bearing 0–359 degrees, speed in dm/s, accuracy in metres.

## Courier to hub

`{"t":"loc","s":<seq>,"ts":<ms>,"st":"free"|"busy","p":[Point, ...]}`

- 1 to 20 points, `dt` ascending. `s` increases by at least 1 within a socket; a frame with a lower or equal `s` is dropped.
- Frame limit 4 KB.

## Hub to clients

| Frame | To | When |
|---|---|---|
| `{"t":"cfg","ivl":{"busy":5000,"free":15000,"idle":60000},"smp":2000}` | courier | on connect |
| `{"t":"snap","now":ms,"c":[CourierState,...]}` | admin | on connect |
| `{"t":"delta","now":ms,"c":[CourierState,...],"gone":[courierId,...]}` | admin | at most once per 2 s, only when something changed |
| `{"t":"cour","ts":ms,"p":[Point,...]}` | customer | right after that courier's `loc`; once on connect with the last point if known |
| `{"t":"lost","at":ms}` | customer | their courier became stale |
| `{"t":"evt","id":eventId,"o":orderId,"v":version,"k":type}` | admin, customer, courier (scoped) | an order changed (outbox relay, at least once); carries no names, phones, addresses, or prices — clients refetch over HTTPS and ignore known ids or versions that are not newer |

`CourierState = [courierId, st, ts, lat, lng, bearing, speed, accuracy, online]`, `online` is 0 or 1.

## Hub rules

1. A courier has one live socket. A customer has one live socket per `(sub, orderId)`. An admin carrying `dev` has one live socket per `(sub, dev)`. In all three cases, a newer connection closes the older one with code 4001.
2. A customer receives location frames for `courierId` from its ticket only, and `evt` frames for its own `(sub, orderId)` only. No frame type ever carries another courier's or order's data to a customer.
3. A courier never receives another courier's data, and receives `evt` frames only when the order is or just was offered or assigned to them.
4. Sockets past `sessionExp` are closed with 4003 and receive nothing more.
5. A courier with no frame for 90 s becomes `online: 0` and its customer gets `lost`. After 15 min it is removed, listed in `gone`, and any courier socket silent for 15 min is closed with code 1000.
6. Rate limit per courier socket: token bucket, capacity 10 frames, refill 1 per second. Excess frames are dropped. 50 drops within 60 s closes the socket with 4008.
7. An invalid frame is dropped and counted. 10 invalid frames on one socket close it with 4002.
8. Admin fan-out is serialized once per flush and the same string is sent to every admin. Admins receive all `evt` frames for their city.
9. The hub uses the WebSocket Hibernation API. The last state is kept in the socket attachment, so a woken hub rebuilds its map from `getWebSockets()`. The attachment also holds the rate limit state.
10. A courier whose socket has been closed for 10 s without reconnecting is saved to Durable Object storage, and the row is deleted on reconnect or removal. Saves and deletes are collected and written in one transaction, at most once per second. A short drop, or every client dropping at once and returning, therefore writes nothing. A woken hub loads these rows, so a courier who lost signal still goes stale, sends `lost` and appears in `gone`. Rows older than 15 min, or for a courier with a live socket, are ignored and deleted. If the hub is evicted inside the 10 s, that courier disappears from the live map until they reconnect; their order is unaffected. There is no storage write per location frame.
11. After a rebuild every courier counts as changed, so admins get a full delta.

## Client rules

- Reconnect with full jitter: `random(0, min(30 s, 4 s * 2^attempt))`. Reset `attempt` after 30 s of stable connection; a failed handshake never resets it. The 4 s base spreads the first wave when every client drops at once.
- Codes 4001, 4002, 4003 and 4008 are not blind-retry codes. 4003: get a new ticket. 4001: stop. 4002 and 4008: wait at least 60 s.
- A courier keeps at most 20 unsent points while offline and sends the newest ones.
