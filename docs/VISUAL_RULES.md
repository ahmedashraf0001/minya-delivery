# Visual rules

Approved by the owner on 2026-12-11: direction A, "سوق الصبح", in `design/explore` (screens `design/explore/shots/a-*.png`, tokens `[data-dir="a"]` in `design/explore/src/styles.css`). It is the reference for look. `design/mockup` is the reference for which screens and states exist, not for look. `design/v3` and `design/v4` were not chosen. Paste this file into every UI brief.

## Idea

Daylight. Warm paper ground, one yellow field, flat cut-out illustrations, canal green. Friendly and solid, with few elements per screen.

## Colour

No colour literals outside the token files. The phones have a night theme (below); the dashboard is light only.

| Token | Value | Use |
|---|---|---|
| `bg` | `#FAF8F2` | screen ground |
| `surface` | `#FFFFFF` | sheets, selected lists, floating controls |
| `paper` / `paper-press` | `#F2EDE1` / `#E6DFCE` | cards, inputs, secondary buttons |
| `teal-soft` | `#E0EFED` | alternate card, light action |
| `ink` / `ink-2` | `#14171C` / `#3D464E` | text, primary button |
| `yellow` / `yellow-press` | `#FFC629` / `#E5AE18` | header field, active route, selected order |
| `teal` / `teal-dark` | `#0F5C5C` / `#0A4040` | chosen option, progress, courier |
| `red` | `#B91C1C` | errors, decline, price above budget |

- At most one yellow field per screen: the header of Home, the request steps, the courier's offer and arrival, and the first-run setup.
- The rest of the app follows the same look (approved 2026-12-15, `design/v6`; findings in `.agents/runs/ui-review/REVIEW.md`): three bottom tabs اطلب / طلباتي / حسابي (hidden inside the request, address and full-screen tracking), the bell alone on the yellow field, a running order first on home, a scene per order state and per request step, one question and one main action per screen, details folded. The mockup's small visual bugs are not part of the design.
- First-run setup (approved 2026-12-15, `design/setup`): introduction, Google sign-in, phone number, WhatsApp code, "confirmed", and the permission explanations share one look: a yellow field with a living scene standing on a road, the rider riding further along it as setup goes on; then the question and the button. Pieces in `core/designsystem/components/SetupScene.kt`.
- Primary button: ink with white text. Chosen option: teal with white text and a tick. Decline: paper with red text.
- Text on yellow is ink. Yellow is never text on a light ground.
- State is never shown by colour alone: add a word or a shape.

### Night (phones), approved 2026-12-12

Neutral greys with equal red, green and blue: no navy or any other tint (the owner rejected the blue night of `design/v4`). Reference: `design/v5/v5-night.png`. The app follows the phone unless the person picks فاتح or غامق in حسابي.

| Token | Night value |
|---|---|
| `bg` / `surface` | `#121212` / `#1C1C1C` |
| `paper` / `paper-press` | `#242424` / `#2F2F2F` |
| `ink` / `ink-2` | `#F2F2F2` / `#B3B3B3` |
| `teal` / `red` | `#5CC2B8` / `#FF7A7A` |

- Yellow stays `#FFC629`; text on yellow stays dark in both themes (`OnYellow`).
- Primary button at night: light face, dark text.
- The town map has a night style, `map/style-night.json` (built with the day one by `map/scripts/build-style.mjs`): neutral grey ground `#1C1C1C`, streets `#2E2E2E` to `#333333`, main roads a touch warm `#3D3A34`, water `#22302F`, labels `#9E9E9E`. The trip keeps its yellow; the done part uses the night teal.

## Motion

Approved 2026-12-12: the apps should feel fluid. Tokens in `MinyaMotion`, pieces in `core/designsystem/components/MinyaMotionComponents.kt`.

- Screens slide in from the end side (left) going deeper and from the start side going back, 360 ms, with a slight scale and fade (`minyaScreenTransition`).
- First appearance: items rise 16 dp and fade in, one after another, 60 ms apart (`riseIn`).
- Loading is the rider riding on a moving road (`RiderLoader`), never a spinner.
- The splash (v6): the road is there from the first frame, the rider rides in and brakes, the name rises just above him, his box hops, then the yellow shrinks into the next screen's field and the rider rides up onto its road (about 1.8 s).
- The courier's offer rises from the bottom with a soft spring and drops away when answered.
- Spot pictures breathe (float, swing, blink) slowly.
- Small changes 200 ms, larger ones 280 ms, curve `(0.2, 0, 0, 1)`. Sheets use a spring with a small overshoot.
- On the map, position interpolates over the real gap between samples; the camera looks ahead in the direction of travel.
- The order's moments stay under 900 ms: request sent, courier accepted, live movement, arrival.
- No motion blocks input. With the phone's animations off, everything jumps to its end state.

## Type

Alexandria, 400 to 700. Western digits, tabular for prices, times and distances. Prices read `145 ج.م`.

Phone sizes (smaller since 2026-12-15, owner: "not so big"): 28 home question, 24 screen question, 36 the one large number (44 only for the splash name), 18 titles and buttons, 16 body, 14 secondary, 11 only for map attribution. No literal sizes in screens: use the typography tokens. Line height at least 1.5 for body text; descenders are never clipped.

## Shape and space

- Radius: 22 cards and sheets, 16 controls, 24 for the lower corners of the yellow field. Pills only for map markers' halos.
- 16 screen margin, 4-based spacing. Touch targets at least 48; main buttons 56.
- Main button sits at the bottom with a 3 px darker lip under it; the lip closes when pressed.
- Cards hold one word and one illustration, or one fact. No cards inside cards, no gradients, no glass effect, no hairline tables on phones.
- Shadows only under things that float over the map.

## Dashboard

Version 2, 2026-12-11: `design/dashboard-v2/pick.png` (choosing a courier), `review.png` (new order), `none.png` (nothing chosen). Values in `design/dashboard-v2/index.html`. It replaces `design/dashboard-layout` and `design/map-3d`.

- One list, on the right, 372 wide: "محتاج مندوب", then "محتاج مراجعة", oldest first. Orders on their way are one closed row at the bottom. The list never disappears and there is no second list.
- A row says what is wanted first, then who and from where; on the other side the wait and the amount. Rows are separated by a thin line, not by cards. The chosen row is yellow. A wait over the limit is red.
- Choosing an order opens one floating tray, at most 940 wide, over the bottom of the map. Nothing chosen, no tray.
- Courier tray: one question, three nearest couriers with number, name, distance to the shop and float, and one button that names the courier.
- Review tray: the full request as the title, four facts under it, and on the other side budget, delivery fee and the approve button. "اسأل" and "ارفض" are text buttons under it.
- The whole trip stays visible above the tray.

## Illustration

App icon (owner, 2026-12-15): the rider on his motorcycle, on yellow for the customer app and light teal for the courier app; notifications use the rider as a one-colour silhouette.

Flat, solid shapes, light from the top left, two tones per material, no outlines. Sources: `design/explore/src/illustrations.js`. Objects stand on the lower edge of their card. The rider stands fully inside the yellow field: wheels are not cut. 3D renders appear only on the map, never in screens.

## Map

Flat, seen from straight above, north up, on phones too. No buildings, no tilt, no height: the owner rejected them on 2026-12-11.

- Town ground `#F5F2EA`, fields `#E6EBDB`, parks `#D3E3C4`, canal `#A5D0CE` without edges. Small streets plain white without edges, larger ones white with edge `#E4DDCE`, main roads `#FFF0C9` with edge `#EBD6A2`. The railway is one thin grey line.
- Street names `#7A7F7E`, each main road named once or twice on screen; smaller streets only close up. The station is plain teal text.
- Trip: yellow 5.5 wide with a thin ink edge, corners rounded, always along streets. Route done: soft teal dashes.
- Place of purchase is a white diamond, the customer an ink dot, both with an ink name tag. A tag never covers a courier, a number or the trip.
- A courier who does not matter for the current question is a small drop pointing where they go: teal when free, grey with a white eye when busy. Signal lost: grey outline, dashed.
- A courier who matters (the candidates, a chosen courier, the customer's own courier), and every courier close up, is the toy-like rider of `design/live-map/rider.js`: few solid shapes, matte palette colours, a thin white outline, a soft shadow on the ground in the direction of travel. It stands on the road at its real position, with the name above it. The older rider of `design/v3/kit` is not used any more.
- Never fake movement. The word for a state is always in the list or tag too.
- "© OpenStreetMap contributors" is always visible on every map.
- A customer sees only the courier of their own active order.

## Live map

Asked for by the owner on 2026-12-11: the map should feel like a game, in the dashboard and in both apps. Reference: `design/live-map/live-desktop.mp4`, `live-phone.mp4` and `design/live-map/index.html`.

- Choosing a courier anywhere (map, tray, list) flies the camera to them in about 1.2 s with a slight pull-back on the way, then follows them, looking ahead in the direction of travel. North stays up, no tilt.
- Two scales: from far, small drops; from zoom 15.5 to 16.5 a drop grows into the rider. Nothing pops.
- The chosen courier's track: behind them a teal trail of the last 300 m that fades out, ahead of them the yellow trip, which draws itself from the courier to the destination once, with small white dashes moving along it. A soft ring breathes under the courier. The destination pulses slowly.
- The rider turns smoothly and leans into bends, up to 16 degrees.
- Green ground close up has flat trees that sway a little. They are decoration: only on fields and parks, never on a street, a building or water.
- One card shows who they are, where they go, distance and estimated minutes. Dashboard: "الخريطة كلها" goes back. Touching the map stops following; one button brings it back.
- Who sees what: the admin can choose anyone; the customer's map follows their own courier by itself; the courier's map follows the courier with the route to the next stop.
- Movement is only what the positions say. No position, no movement: rider grey, ring dashed, dashes on the route stop.
- Reduced motion: the camera jumps, no pulse, sway or dashes. The map stops drawing when nothing moves and when the screen is hidden. Target 60 fps on the dashboard and on a mid-range phone; trees and dashes go first when frames are late.

## Words

Egyptian Arabic, short and concrete, RTL. A button says what happens. Errors say what happened, whether money moved, and what to do. No slogans, no exclamation marks, no emoji.

Since 2026-12-18 a request goes straight to the nearest free courier (`docs/AUTO_DISPATCH.md`), so after sending the customer reads that we are looking for the nearest courier. The office reviews the day afterwards in «الجرد».

## Every screen has

Loading, empty, error and offline states, and works at 360 wide with the largest system font.

## Prototype shortcuts that must not ship

- Collecting: the courier never picks cash, prepaid or difference. The server decides the case and shows one amount.
- Waiting for price approval: the screen moves on when the server says so, and the purchase step stays locked until then.
- Offers arrive by themselves.
- The courier's earnings per order are not shown until the partner share is agreed.
- Amounts, names and distances in the prototypes are samples.
