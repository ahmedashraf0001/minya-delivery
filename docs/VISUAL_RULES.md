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

## Illustration

Flat, solid shapes, light from the top left, two tones per material, no outlines. Sources: `design/explore/src/illustrations.js`. Objects stand on the lower edge of their card. The rider stands fully inside the yellow field: wheels are not cut. No 3D renders anywhere.

## Map

- Warm paper ground with white streets, teal canal, teal-cased main roads, quiet green fields. Colours from the `a` theme in `design/explore/src/map-engine.js`; geometry and label placement from `design/v3/kit`, which fixed bridges, railway and Arabic labels.
- Fields are real shapes, never a grid of square tiles. The railway is one thin line.
- Route ahead: yellow with an ink casing. Route done: soft teal dashes.
- Place of purchase is a diamond, the customer is a circle, name tags are ink.
- The courier is the flat top-down motorcycle from `map-engine.js`: teal, with a yellow box when free and a striped one when busy. It turns to its heading, stays on the road and stays readable at 36. Signal lost: grey, dashed ring, time last seen. Never fake movement.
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
