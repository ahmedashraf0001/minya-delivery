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

Version 2, 2026-12-11: `design/dashboard-v2/pick.png` (choosing a courier), `review.png` (new order), `none.png` (nothing chosen). Values in `design/dashboard-v2/index.html`. It replaces `design/dashboard-layout` and `design/map-3d`.

- One list, on the right, 372 wide: "محتاج مندوب", then "محتاج مراجعة", oldest first. Orders on their way are one closed row at the bottom. The list never disappears and there is no second list.
- A row says what is wanted first, then who and from where; on the other side the wait and the amount. Rows are separated by a thin line, not by cards. The chosen row is yellow. A wait over the limit is red.
- Choosing an order opens one floating tray, at most 940 wide, over the bottom of the map. Nothing chosen, no tray.
- Courier tray: one question, three nearest couriers with number, name, distance to the shop and float, and one button that names the courier.
- Review tray: the full request as the title, four facts under it, and on the other side budget, delivery fee and the approve button. "اسأل" and "ارفض" are text buttons under it.
- The whole trip stays visible above the tray.

## Illustration

Flat, solid shapes, light from the top left, two tones per material, no outlines. Sources: `design/explore/src/illustrations.js`. Objects stand on the lower edge of their card. The rider stands fully inside the yellow field: wheels are not cut. 3D renders appear only on the map, never in screens.

## Map

Flat, seen from straight above, north up, on phones too. No buildings, no tilt, no height: the owner rejected them on 2026-12-11.

- Town ground `#F5F2EA`, fields `#E6EBDB`, parks `#D3E3C4`, canal `#A5D0CE` without edges. Small streets plain white without edges, larger ones white with edge `#E4DDCE`, main roads `#FFF0C9` with edge `#EBD6A2`. The railway is one thin grey line.
- Street names `#7A7F7E`, each main road named once or twice on screen; smaller streets only close up. The station is plain teal text.
- Trip: yellow 5.5 wide with a thin ink edge, corners rounded, always along streets. Route done: soft teal dashes.
- Place of purchase is a white diamond, the customer an ink dot, both with an ink name tag. A tag never covers a courier, a number or the trip.
- A courier who does not matter for the current question is a small drop pointing where they go: teal when free, grey with a white eye when busy. Signal lost: grey outline, dashed.
- A courier who matters (the three candidates, the courier of a chosen order, the customer's own courier) is the 3D rider of `design/v3/kit/export` (nile, day, p50) centred in a white disc of 54, with a name tag above it: white with an ink number, or teal with a yellow number and a teal ring for the chosen one. One rider never stands free on the map.
- Never fake movement. The word for a state is always in the list or tag too.
- "© OpenStreetMap contributors" is always visible on every map.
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
