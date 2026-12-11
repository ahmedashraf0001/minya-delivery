# edge

Cloudflare Worker + `CityHub` Durable Object implementing `docs/REALTIME_PROTOCOL.md` (v1), plus a Node load simulator.

## Setup

```bash
cd edge
npm install
```

Copy `.dev.vars.example` to `.dev.vars` and fill in local secrets for `npm run dev`.

## Verification

```bash
npm run typecheck
npm test
npm run depcruise
npm run test:e2e
npx wrangler deploy --dry-run
```

## Order Detail Point & Photo Shape (`GET /v1/orders/:id`)

- `address_point` and `purchase_point`: normalized by the Worker from PostGIS geometry to `{"lat": number, "lng": number}` or `null`.
  - Owning customer: receives `address_point` and `purchase_point` (null if not provided).
  - Assigned courier: receives `address_point` and `purchase_point` as `{"lat": number, "lng": number}` (or `null` when not set) while the order is in `accepted..arrived` (`app.courier_can_see_customer(state)`); both are `null` while `offered` or in terminal states.
  - Admin: `address_point` and `purchase_point` are `null` on `order_detail` (use `GET /v1/admin/queue` for dispatch map coordinates).
- `photos`: array of `{"kind": "request" | "price" | "receipt", "url": string, "expires_at": string}`. If photo signing fails, the response still succeeds with `photos: []` and `photos_unavailable: true`.

## Load Simulator

Against a local Wrangler dev server (starts and stops it automatically with temporary secrets):

```bash
npm run sim:local -- --couriers 100 --customers 60 --admins 2 --seconds 60 --out sim/results/local-100.json
npm run sim:local -- --couriers 1000 --customers 600 --admins 2 --seconds 120 --drop-all-at 60 --out sim/results/local-1000.json
```

Against an already running server (`TICKET_SECRET` and `METRICS_TOKEN` in environment):

```bash
npm run sim -- --url ws://127.0.0.1:8787 --couriers 100 --customers 60 --admins 2 --seconds 60 --out sim/results/out.json
```
