# Visual rules

Approved by the owner on 2026-12-11: direction A, "سوق الصبح", in `design/explore` (screens `design/explore/shots/a-*.png`, tokens `[data-dir="a"]` in `design/explore/src/styles.css`). It is the reference for look. `design/mockup` is the reference for which screens and states exist, not for look. `design/v3` and `design/v4` were not chosen. Paste this file into every UI brief.

## Idea

Daylight. Warm paper ground, one yellow field, flat cut-out illustrations, canal green. Friendly and solid, with few elements per screen.

## Colour

No colour literals outside the token files. Light theme only for now, dashboard included.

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

- At most one yellow field per screen: the header of Home, the request steps, the courier's offer and arrival.
- Primary button: ink with white text. Chosen option: teal with white text and a tick. Decline: paper with red text.
- Text on yellow is ink. Yellow is never text on a light ground.
- State is never shown by colour alone: add a word or a shape.

## Type

Alexandria, 400 to 700. Western digits, tabular for prices, times and distances. Prices read `145 ج.م`.

Phone sizes: 36 home question, 28 screen question, 40 to 52 the one large number, 20 titles and buttons, 16 body, 14 secondary, 11 only for map attribution. Line height at least 1.5 for body text; descenders are never clipped.

## Shape and space

- Radius: 22 cards and sheets, 16 controls, 24 for the lower corners of the yellow field. Pills only for map markers' halos.
- 16 screen margin, 4-based spacing. Touch targets at least 48; main buttons 56.
- Main button sits at the bottom with a 3 px darker lip under it; the lip closes when pressed.
- Cards hold one word and one illustration, or one fact. No cards inside cards, no gradients, no glass effect, no hairline tables on phones.
- Shadows only under things that float over the map.

## Dashboard

Approved 2026-12-11: `design/dashboard-layout/layout-b.png`, and `layout-a0.png` before an order is chosen. The columns of `a-05-dashboard.png` are replaced.

- One list, on the right: orders grouped by what they need from the admin ("محتاج مندوب", "محتاج مراجعة"), oldest first in each group. Orders on their way are one closed row at the bottom. The list never disappears.
- Choosing an order opens one tray over the bottom of the map. It asks one question and holds its answer: "مين ياخد طلب سلمى؟" with the three nearest couriers and one button, or the review of a new order. Nothing chosen, no tray.
- The three couriers carry the numbers 1 to 3 in the tray and on the map. The chosen number is yellow, the others ink.
- The map keeps the whole trip visible above the tray.
- No second list beside the first, anywhere.

## Illustration

Flat, solid shapes, light from the top left, two tones per material, no outlines. Sources: `design/explore/src/illustrations.js`. Objects stand on the lower edge of their card. The rider stands fully inside the yellow field: wheels are not cut. 3D renders appear only on the map, never in screens.

## Map

Approved 2026-12-11: `design/map-3d/dashboard-3d-buildings.png` (overview) and `design/map-3d/b-near.png` (close). Values in `design/map-3d/index.html`. This replaces the flat map of direction A.

- Tilted: pitch 52 in overview, 55 close. North stays up in the dashboard.
- Ground `#F6F3EC`, fields `#DCE6D0`, canal `#8CC5C1` with edge `#7FB9B6`, streets white with a thin warm edge, main roads `#FFE9B0` with edge `#E3C88A`. No teal or dark road outlines. The railway is one thin line.
- Buildings are real footprints in `#F0EADD`, low in overview and full height close up, and always quieter than streets and route. They never cover a street. Their heights are estimates: never show a height or a floor count as a fact.
- Street names are grey `#6A6F70`, main roads only in overview, smaller streets close up. The station is plain teal text, no box.
- Route ahead: yellow with a thin `#B87D00` edge. Route done: soft teal dashes.
- Place of purchase is a diamond, the customer is a circle, name tags are ink and move aside when they would hide a street name or a courier.
- The courier is the 3D rider of `design/v3/kit/export` (nile, day), about as wide as a main road and a half: 50 px frame in overview, 84 close up. It stands on the road, turns to its heading and has a soft ground shadow. Free: full colour. Busy: faded. Signal lost: grey with a dashed ring and the time last seen. The word for the state is always in the list or tag too. Never fake movement.
- The chosen courier has a flat yellow ring on the ground.
- "© OpenStreetMap contributors, Microsoft" is always visible on every map.
- A customer sees only the courier of their own active order.

## Motion

- Small changes 200 ms, larger ones 280 ms, curve `(0.2, 0, 0, 1)`. Sheets use a spring with a small overshoot.
- Position interpolates over the real gap between samples. The camera looks ahead in the direction of travel.
- Four designed moments, each under 900 ms: request sent, courier accepted, live movement, arrival. Nothing else draws attention.
- Reduced motion is respected. No motion blocks input.

## Words

Egyptian Arabic, short and concrete, RTL. A button says what happens. Errors say what happened, whether money moved, and what to do. No slogans, no exclamation marks, no emoji.

The admin reviews every request first, so after sending the customer reads "بنراجع طلبك", not that a courier is being chosen.

## Every screen has

Loading, empty, error and offline states, and works at 360 wide with the largest system font.

## Prototype shortcuts that must not ship

- Collecting: the courier never picks cash, prepaid or difference. The server decides the case and shows one amount.
- Waiting for price approval: the screen moves on when the server says so, and the purchase step stays locked until then.
- Offers arrive by themselves.
- The courier's earnings per order are not shown until the partner share is agreed.
- Amounts, names and distances in the prototypes are samples.
