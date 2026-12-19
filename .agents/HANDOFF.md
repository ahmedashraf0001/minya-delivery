# Handoff, 2026-12-19

## 2026-12-19: start here (next session)
Production now:
- Migrations through `20261218000005` are applied (auto dispatch, phone per side).
- Worker version `bde85799`: the hub sends offers through the outbox at once.
- The dashboard is unchanged since 2026-12-18.
- Auto dispatch is on: 600 s give-up, 1 free paid cancel a day.
- Couriers: ahmedashrafemail and osamahaggag53 (منيا القمح, partner «شريك تجريبي»).

Done this session (commits `24f541d`, `920384a`, `5219345`, `7aa3306`):
- Orders go straight to the nearest courier (`docs/AUTO_DISPATCH.md`).
- The price is agreed with the customer before buying. Cancel fines exist; an unpaid fine never blocks by itself (the office decides).
- The customer forms ask fewer questions, the wording was audited, and the budget question is gone.
- One phone number may sit on a customer account and a staff account (`20261218000005`).
- The late-offer bug is fixed: offers used to arrive about 47 s late, after the 45 s window.

Owner decisions for the courier order flow (locked; full list in the memory note "courier-flow-redesign"):
- **Look.** Keep the CURRENT design language (`docs/VISUAL_RULES.md`, look A, Alexandria). The owner did not find the redesign different enough. Only the bottom step card must change, because its look is "provoking".
  - `design/courier-v8` (latest pass) holds the flows to build, not the look.
  - `docs/design-research/` holds the research and an unapproved design plan, for later reference.
- **No delivery code.** Delivery is a swipe «سلّمت وحصّلت» with a 5 s undo. The customer gets a quiet «طلبك اتسلّم · لو مستلمتش بلّغنا», and the delivery location is saved for the office.
- **The app suggests, the courier confirms.** Location never records a step by itself. Near the shop or the customer, the card rises and asks; that needs a precise fix held about 20 s. The shop button is locked beyond 100 m, with a «مش لاقي المكان؟» reason the office sees.
- **No step may trap the courier.** Every step has «فيه مشكلة؟» exits that flag the order for the office and move it forward or close it:
  - shop closed, or bought elsewhere;
  - customer not answering the price;
  - no receipt (photo of the goods instead);
  - address changed (move the pin, the route updates);
  - customer absent (wait timer, then the office).
  The office can always move or close an order.
- **Shops on the map.**
  - A real street map with shops as labelled category pins, search «دوّر على محل», and «هشتري من هنا», which reroutes at once.
  - After the purchase the map switches to the customer by itself.
  - Routing uses the offline `StreetRouter` already in the app.
  - Planned base map: OpenFreeMap online, with the bundled style kept as the offline fallback.
- **Price approval.** The customer gets a notification with the full price («185 ج + 30 توصيل = 215 ج») and وافق / مش موافق buttons. It opens an approval sheet in the app.
- **Hands-free but confirmed.**
  - Big one-hand targets and a minimal driving card.
  - Sound and vibration on arrival suggestions and on the customer's answer.
  - A built-in number pad for the price.
  - A clear offline strip with queued steps.
- **The UI changes with the step** (card height, camera, transitions). The owner expects this everywhere.

Customer app ideas from the owner (need questions and a mockup first):
- Forms: one shared skeleton, the same order of steps for every category, with a category-specific middle step. Food, pharmacy, grocery and mechanics each get their own form, plus a generic one for anything else.
- Redesign the request, waiting and tracking steps the way the courier steps were redesigned.
- The customer watches the courier move live on the map. Tracking already has this partly; check it.

Work in progress:
- «الجرد» (day count) is unfinished on branch `wip/day-count`: not reviewed, not gated. Its brief is `.agents/briefs/daycount-build.txt`.
  - Its migration is `20261218000006`. The local DB has a stray version `20261218000004` recorded, so reset the local DB first.
  - Deploy the dashboard after it is done (owner asked).
- Dispatch modes for the office (automatic with a nearest-vs-fair slider and demand suggestions, or manual with an automatic fallback): `.agents/queue.txt`. It needs a mockup first.
- In-app chat with the courier: after «الجرد».

Waiting on the owner:
- A dashboard admin user with a real email, made in Supabase; then promote it to admin of منيا القمح.
- The customer accounts f9094941 and osamahaggag.ae must re-confirm their phone by WhatsApp code once.
- Customer app: show «أكّد رقمك الأول» for `phone_not_verified`.

Owner preferences: plain Egyptian Arabic in chat, with no English tech words. APKs go out only when everything is checked on two emulators end to end (flow, UI, repeated wording, bugs).

## State
- Branch `main`, public repo: https://github.com/ahmedashraf0001/minya-delivery. `minya-delivery` and "مشوار" are temporary names.
- Plan: `docs/PLAN.md`. Contracts: `docs/REALTIME_PROTOCOL.md`, `docs/ORDER_STATES.md`, `docs/CUSTOMER_API.md`. Rules for every screen: `docs/VISUAL_RULES.md`. Deployed 2026-12-12 (see Production below).
- `supabase/` and `edge/`: orders, dispatch, sign-in, admin and customer API, live hub.
- `dashboard/`: flat live map, review, offer, sign-in, all connected to the server. `npm run test:live` proves it against the local stack.
- `android/`: customer sign-in and order screens. The courier app has sign-in, shift (location foreground service, courier socket), offer, steps, price + receipt upload and delivery (`feature/courier`). `core/media` holds PhotoProcessor for both features.
- `map/`: town map, street graph and rider pictures used by the dashboard and the apps.
- Local stack: `npm run db:start` at the root (Docker Desktop must run). The hook secret is in the ignored `supabase/.env.local`.

## Production (2026-12-12)
- Supabase project `minya-delivery` (ref `kuctbkyyyrummmrzihxp`, Frankfurt, free) in org AHMEDSOrg. CLI: `npx supabase link --project-ref kuctbkyyyrummmrzihxp`, then `npx supabase db push --linked --yes`. First data: `supabase/production/bootstrap.sql` (town, settings 9:00 to 24:00, one zone; fees and caps marked OWNER are placeholders).
- Auth/API config: `node supabase/production/make-config.mjs <worker-url>`, then `npx supabase config push --workdir .agents/runs/prod-supabase --remote=kuctbkyyyrummmrzihxp --yes` with `supabase/.env.production` exported (it holds the hook secret).
- Worker: https://minya-delivery-edge.ashrafalaslogy90.workers.dev (Cloudflare free). `cd edge && npx wrangler deploy`. Secrets set with `wrangler secret bulk`; generated ones are in the ignored `supabase/.env.production`.
- Firebase project `minya-delivery`: both Android apps registered; `google-services.json` files and `supabase/firebase-admin.json` are local only (ignored). The Worker has the FCM secrets; the key was checked against Google.
- Dashboard (2026-12-18): https://minya-dashboard.ashrafalaslogy90.workers.dev, static files on Cloudflare (`dashboard/wrangler.jsonc`; Pages now hands new projects to Workers static assets). Deploy: `cd dashboard && npx vite build && npx wrangler deploy` (the build takes production settings from the ignored `.env.local`). The Worker secret `CORS_ALLOWED_ORIGINS` holds this address and http://127.0.0.1:5173.
- Not yet: SMS provider (sign-in codes do not go out), Play listing.

## 2026-12-15
- First-run setup redesigned (df85956): `design/setup`, `SetupScene.kt`; intro, sign-in, phone, WhatsApp code, "confirmed", permission screens.
- Notifications (ae3263c): pushes carry Arabic title/body (server `notification-copy.ts`), inbox table `app.notifications` + `GET /v1/notifications`, `POST /v1/notifications/read`; bell on customer home, `NotificationsScreen`; permission asked in setup. Courier inbox screen not built yet (API works for couriers too).
- WhatsApp reply links to `/app/open/<app>` (App Link; Worker secret `ANDROID_CERT_SHA256` holds the DEBUG keystore fingerprint only: add the release fingerprint before Play). Android cannot reopen an app by itself from the background; the link is one tap.
- `app.profiles.tester` lets an account order outside hours; the owner's account is a tester in production. Debug builds also skip the closed screen.
- Both apps installed on the owner's phone (Samsung A56, adb wireless `192.168.1.14:36095`, port changes on reconnect).
- UI review done (`.agents/runs/ui-review/REVIEW.md`); mockup `design/v6` APPROVED by the owner (its small visual bugs are not the design). Type scale made smaller (28/24/36/18/16/14) in `MinyaTypography`. Implementation queued as UI-v6-1..4 in `.agents/queue.txt`; each phase: build, look.sh shots day/night/largest font, install on the owner's phone, commit.

- UI-v6-1 (017eebd): splash v2, home rebuilt (running order is the whole screen), bottom tabs اطلب/طلباتي/حسابي. UI-v6-2: request steps with scenes (step 2 = two choice cards + full-screen shop map, step 3 = only the number in the card, fee/total above send), sent moment with SceneTick, order state screen before a courier (scene per state, one action, facts folded). New look scenes: home, home_live, home_review, req1..3, req2_shop, sent, review, clarify, finding, price.
- UI-v7 (design/v7 approved): launcher icon is the rider (`ic_minya_launcher`, `_courier`, `ic_minya_notify` for notifications); review page rebuilt; each home category opens its own step 1 (food: restaurant field feeds the purchase place; grocery: lines + what to do when missing; parts: photo first + vehicle; papers: where the errand goes). The server still stores only the request text, so `composeRequestText` (feature/order `RequestText.kt`) writes the category's parts into it as lines. Queued: P-category-server.
- Known: 2 older sign-in UI tests fail since the setup redesign (`whatsappConfirmationOpensHome` looks for "الكود 482915", `b2CustomerUnchecked…` for the wrong-role title); not touched yet. On Windows run look.sh with Git Bash (`"C:\Program Files\Git\bin\bash.exe"`), plain `bash` is WSL.

## 2026-12-16: courier map, shops, profile photos (merged into `main` 2026-12-17)
- Migration `20261216000001_shops_avatars.sql` (applied to production 2026-12-16 as version 20261216000001): `app.shops` + `api.courier_shops/add_shop/set_shop_active`, `profiles.avatar_path/photo_hidden`, private bucket `avatars`, `api.set_my_avatar`, `api.my_face`, the offer gains `rough_point`, `purchase_point`, `customer_face`, and `api.courier_order_brief`.
- Edge module `places` (routes in `docs/COURIER_API.md`): shop suggestions per order through OpenRouter (`OPENROUTER_API_KEY`, optional `OPENROUTER_MODEL`, default `openrouter/free`) with a keyword fallback, cached in the Workers cache. Without the key the keyword reading answers.
- Courier app: the map is always on during a shift. The offer is a sheet on the map (same test tags), the request is a bubble with the customer's face at the rough spot, the town's shops are dots and the suggested ones numbered yellow diamonds, and «+ محل» adds the shop the courier stands at.
- Customer app: photo in حسابي (pick, 512 px square, upload, remove). Order photos now keep JPEG quality ≥ 74 and shrink the picture a little instead (target 1.2 MB, `CompressionLadder`).
- The shop list starts empty: couriers (or the office) add shops as they go.
- Migration `20261217000001_shops_security_fixes.sql` (closes `app.is_shop_category` to anon, full index on `shops.city_id`) is applied to production, and the Worker with the `places` module is deployed (2026-12-17, version `976d673c`; the one before it is `68449f5b`, go back with `npx wrangler rollback`). `OPENROUTER_API_KEY` was set by the owner on 2026-12-17; no suggestion has gone through it yet (the shop list is empty).
- Production test setup: the owner's second Google account is a courier in منيا القمح under partner «شريك تجريبي»; the main account stays the customer.

## 2026-12-17: dashboard sign-in by email and password
- The owner chose email and password over Google for the dashboard (`features/auth`). The phone code stays behind «ادخل برقم الموبايل» and needs an SMS provider. `npm run test:live` signs the admin in this way; stop a running dashboard first, Vite allows one per project.
- Run it against production with `.claude/launch.json` → `dashboard` (http://127.0.0.1:5173, settings in the ignored `dashboard/.env.local`). The Worker secret `CORS_ALLOWED_ORIGINS` holds that address and the hosted one.
- Production auth: a new email must be confirmed by its owner, and passwords need 12 characters (`make-config.mjs`). Sign-up is open and makes customers only.
- Making an admin: the owner adds the user in Supabase (Authentication, Users, Add user, auto confirm) with an email no customer or courier uses, then `app.profiles` gets role `admin` and the city. The first admin was made and signed in on 2026-12-17. The owner's customer account has no verified phone, which `create_order` requires.

## 2026-12-17: map fix, screen audit, shop learning, simulation (deployed 2026-12-18)
Commits `2950a0d`, `c4923fa`, `e74ef58` and the docs commit after them. Deployed to production on 2026-12-18 with the dashboard sections (see Production). The new apps are not on the owner's phone yet.
- Map (dashboard and both apps): between two positions the rider rides along the streets (`courierWay.ts`, `CourierWay.kt`, straight only when no sensible street way exists), faces the way it moves, stands along the street when still, ignores GPS jitter (4 m, or 15 m with speed 0). The rider picture's pose accounts for its 50° camera (`cameraElevationDeg` in `map/sprites/couriers.json`). Size grows with zoom: 54/66 px at follow zoom, 40 to 110. The courier app derives a bearing from movement when the phone gives none.
- Screens: `docs/UI_AUDIT_2026-12-17.md` (56 findings from running the real apps in the simulated town). Fixed: customer home, request steps, order screen, my orders (sections, Arabic dates in res `time_*`), account, notifications; courier offer and steps with a pinned footer, auto-clearing notice, delivered confirmation, arrival-far question, end-shift confirmation, one call button. Map bubbles stay inside the screen. Not done: finding 27 (disabled PrimaryButton face, designsystem), the courier has no earnings/history/account/sign-out screen yet (UI-v6-4).
- Server: a database that does not answer in 5 s gives 503 `upstream_unavailable` + Retry-After 2 instead of 500; the apps treat it as a timeout (press keeps its key, sent again). Command limit per user 30 → 120 a minute (an admin needs 3 commands per order).
- Shop learning (migration `20261218000001_shops_learn.sql`, applied to production 2026-12-18 with the 200 open-data shops): «اشتريت منين؟» in the courier app at the price/receipt step; `POST /v1/courier/orders/:id/shop`; shops confirmed and `also_sells` learned only from two different couriers; positions within 200 m of `origin_point`; suggestions rank bought-from shops higher (docs/COURIER_API.md). 200 open-data shops (Overture Maps, CDLA-Permissive-2.0) in `supabase/shops/`; import with `node supabase/scripts/shops-sql.mjs <city id> | docker exec -i supabase_db_minya-delivery psql -U postgres` (locally done; production: same SQL through `npx supabase db query --linked` or the SQL editor, after the migration). Sonnet security review done, findings fixed.
- Simulation: `edge/sim/world.ts` runs a made-up town on the local stack (bots for customers, couriers and the office, 11 stories, books check, timings, report JSON in `.agents/runs/sim/`). `android/scripts/sim.sh` puts the real apps on two emulators in it (debug-only sign-in). 40 orders: all 40 ended as their story expects. Load results: `docs/CAPACITY_2026-12-17.md`.
- Dashboard sections mockup `design/dashboard-v3`: approved by the owner 2026-12-18 and built (next section).
- Emulator check (2026-12-17, real apps in the live town): courier offer with pinned buttons, «اشتريت منين؟» (saved in the database), price, receipt photo, «لسه بعيد حوالي 600 م. وصلت فعلاً؟», delivery and «اتسلّم ✓ / حصّلت 75 ج.م» all work. Customer request steps 1 to 3, sent screen and account look right; the dashboard reviewed and approved the app's order. Not seen: customer live tracking (all bot couriers were busy).
- Ranking cap found on the emulator: bots kept buying at one shop (65 times) and it outranked nearer shops; purchases now count up to 15 (at most 2.4 times nearer), and sim couriers pick among the top three.
- APKs of this state (pointing at production) are in the ignored `.agents/runs/apk/`. The phone was not reachable over wireless adb, so they are not installed. On 2026-12-18 the owner got a 29.7 MiB arm64-only copy of the courier APK (same debug key) through Remote Control; it was not tried on a real phone.
- The AI shop picks (OpenRouter) were not tried: the key lives only in production secrets. The keyword fallback works locally.

## 2026-12-18: dashboard sections (deployed 2026-12-18)
- Production on 2026-12-18: migrations 20261218000001 and 20261218000002 applied, 200 open-data shops imported into منيا القمح, Worker version `af7b5725` (the one before is `976d673c`), dashboard hosted (see Production). Checked: the sign-in page loads without console errors, CORS answers the hosted origin, the new routes answer 401 without a token. Not checked: signing in to the hosted dashboard (owner's password).
- The dashboard has a side rail: المباشر (the old live screen, kept mounted and hidden so its socket stays on; its map stops drawing while hidden), الطلبات (history with period, state, search, and an order panel with timeline, photos and facts), المناديب (stats per courier), المحلات (map of shops, newly learned, most bought; confirm, rename, move, merge, turn off), الأرقام (orders a day, where time goes, why orders failed, busy hours). Sections live in `dashboard/src/features/sections/`, the rail in `dashboard/src/layout/`.
- Server: migration `20261218000002_admin_sections.sql`, seven admin routes in `edge/src/modules/reports/`, contract in `docs/ADMIN_SECTIONS_API.md`. Admin-only and limited to the admin's city; an admin without a city gets 403 here. Moving a shop makes it the office's (`source = person`, confirmed), so purchases no longer pull it. Sonnet security review: no high or medium findings.
- Checked in the simulated town with headless Chrome (1440×900): every section, the order panel and a chosen shop. Fixed: the doubled «مشوار» heading (the live column now says «المباشر»), the reversed phone number, «99+» on the badge, missing timeline words.
- Local note: port 8787 may be taken by another program on this machine; `edge/sim/world.ts --port 8788` works and `dashboard/.env.sim.local` points at 8788.

## Next (in this order)
1. Deployed 2026-12-18. Left: the owner signs in to the hosted dashboard, installs the new apps, places one real order with the two accounts, and the AI picks get tried once.
2. Courier: earnings and history screen, account/sign-out, off-shift screen (UI-v6-4).
3. Load: see `docs/CAPACITY_2026-12-17.md` for what to watch before many couriers join.

## Next (older list)
1. `P2-android-courier`: done. Look at it with `APP=courier android/scripts/look.sh shot <offer|to_shop|at_shop|price_pending|purchased|to_customer|arrived>`; `tap "<text>"`, `type`, `enter`, `hidekb` drive it. Not tried yet on a real phone with GPS and the live server.
2. Track (customer) is done. Open question to the owner: cap the rider at 88 dp instead of 124 dp when zoomed in (`LiveTripPainter.kt`).
3. UI v5 (`design/v5`, approved 2026-12-12). Phase 1 done: night theme (neutral grey), motion (`MinyaMotion`, `riseIn`, screen transitions, `RiderLoader`), splash, intro, location and battery explanations, حسابي with theme choice, courier offer card motion and «فيه مشكلة؟». Phase 2 done (migration `20261212000001_hours_rating_account.sql`): opening hours per city (production row must get `open_minute` 540, `close_minute` 1440; the dev seed is always open), «مقفولين» card on home and screen instead of a new order, forced update (`min_customer_version`, `min_courier_version` against versionCode, `GET /v1/app`), rating after delivery, account deletion in حسابي (`DELETE /v1/me`), night map style, courier heads-up with sound for an offer while the app is behind. Not done: the full-screen offer over the lock screen (Play allows that permission only for calling and alarm apps), the customer's push permission (waits for push). `MINYA_SUPPORT_PHONE` and `MINYA_ADMIN_PHONE` in local.properties turn on the help and office links.
4. Payments, courier float and settlements (phase 4) wait for the owner's answers below.

## Known gaps
- Orders have no short number on the server.
- The street data has no one-way information, so a drawn trip may go against a one-way street. Fetch OpenStreetMap again with the one-way tags.
- The server does not report a courier's float, so the dashboard does not show it.

## How work runs
- See the app without a server: `android/scripts/look.sh` (run `look.sh emulator` as a background task, then `wait`, `install`, `shot <scene>`, `film`, `size 360dp|largest|normal`). It opens the debug-only LookActivity, which replays a ride on the real map, and saves screenshot, visible texts, errors and frame times in `.agents/runs/look/`. Emulator frame times are not phone frame times.
- agy has only Gemini Hydrogen (2026-12-11): light tasks go there, Claude does the heavy ones itself (owner).
- One heavy thing at a time on this machine: never the emulator and the database or the live test together.
- Claude writes `.agents/briefs/<id>-body.txt` and dispatches through the `agy-relay` MCP. Pass `model`, `effort` and `forceModel: true`: without it a used-up Gemini quota silently switches the run to Claude Sonnet.
- Watch runs with `~/agy-relay/data/wait-run.sh <runId> "<label>"` in the background. It returns on finish, quota error or 25 minutes of silence.
- The relay keeps a model blocked for 5 h after a quota error even if the quota returns earlier: `agy_models` with `clearQuota: "*"`.
- Fresh conversation for every fix round. Haiku reviews; Sonnet for auth, permissions and money. Claude runs the gates, looks at the screenshots and commits.
- The owner writes Egyptian Arabic, wants short replies, and is often on Remote Control.

## Waiting on the owner
2. App name.
3. 20 real addresses in Minya al-Qamh.
4. Whose money the courier float is, and who carries a refused delivery.
5. Partner share and the fee per zone.
6. Business accounts for Vodafone Cash and InstaPay, and the refund policy.
7. Legal review of medicine delivery.
8. SMS provider for Egypt, CAPTCHA, and a Firebase project (before launch).
