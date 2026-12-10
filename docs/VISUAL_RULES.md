# Visual rules

Approved by the owner on 2026-12-10 from `design/mockup/index.html` (commit 8a4fb35). That mockup is the reference for anything not written here. Paste this file into every UI brief.

## Idea

Asphalt and road paint. Neutral greys and near-black ink carry the interface. Yellow marks what is live, and only that.

## Colour

No colour literals outside the token files.

| Token | Light | Use |
|---|---|---|
| `bg` | `#EEF0F3` | map ground, screen ground behind sheets |
| `surface` / `surface-muted` / `surface-press` | `#FFFFFF` / `#F3F5F8` / `#E5E9EF` | |
| `border` / `border-strong` | `#D5DBE3` / `#B6BFCB` | hairlines / input outlines |
| `ink` / `ink-2` / `ink-3` | `#14171C` / `#48505E` / `#5A6372` | text, primary buttons |
| `yellow` | `#FFC629` | courier, active route, current step, live label |
| `red` / `red-surface` / `red-border` | `#C62828` / `#FDF2F2` / `#E5B4B4` | errors, refusal, price above budget |

Dashboard (dark only): `bg #111418`, `surface #181C22`, `surface-2 #212730`, `border #2C3440`, `ink #F2F4F8`, `ink-2 #A3AEBE`, `red #FF7A7A`, same yellow.

- Primary button: ink with white text (white with ink text on dark). Never yellow.
- Text on yellow is ink. Yellow is never text on a light ground.
- State is never shown by colour alone: add a word or a shape.

## Type

Alexandria, 400 to 700. Western digits, tabular for prices, times and distances. Prices read `145 ج.م`.

Phone sizes: 20 titles, 18 emphasis, 16 inputs and buttons, 14 body, 13 secondary, 12 labels. 11 only for map attribution. Line height at least 1.5 for Arabic body text; descenders are never clipped.

## Shape and space

- Radius: 4 tags, 8 controls, 12 floating panels, 16 sheet top corners. Nothing rounder except circles on the map.
- 16 screen margin, 4-based spacing. Touch targets at least 48.
- Lists are rows with hairlines. No cards inside cards, no coloured side stripes, no decorative gradients, no glass effect.
- Shadows only under things that float over the map: sheet and floating controls.

## Map

- Muted style from `design/mockup/src/map-engine.js`, light for the apps and dark for the dashboard. Street names stay readable.
- Route ahead: yellow with an ink casing, rounded corners. Route done: grey dashes.
- Place of purchase is a diamond, the customer is a circle.
- The top-down motorcycle is the product's signature. It rotates to its heading, stays on the road and stays readable at 36. Signal lost: grey with a dashed ring and the time last seen. Never fake movement.
- Markers and callouts win over street labels.
- A customer sees only the courier of their own active order.

## Motion

- Small changes 200 ms, larger ones 280 ms, curve `(0.2, 0, 0, 1)`. Sheets use a spring with a small overshoot.
- Position interpolates over the real gap between samples. The camera looks ahead in the direction of travel.
- Designed moments: sending a request (under 900 ms), courier accepted, live movement, arrival. Nothing else draws attention.
- Reduced motion is respected. No motion blocks input.

## Words

Egyptian Arabic, short and concrete, RTL. A button says what happens. Errors say what happened, whether money moved, and what to do. No slogans, no exclamation marks, no emoji.

The admin reviews every request first, so after sending the customer reads "بنراجع طلبك", not that a courier is being chosen.

## Every screen has

Loading, empty, error and offline states, and works at 360 wide with the largest system font.

## Mockup controls that must not ship

The mockup contains demo shortcuts. The real apps replace them:

- Collecting: the courier never picks cash, prepaid or difference. The server decides the case and shows one amount.
- Waiting for price approval: no "approval arrived" button. The screen moves on when the server says so, and the purchase step stays locked until then.
- Waiting for an order: no "show next order" button. Offers arrive by themselves.
- What the courier earns per order (20 in the mockup) is sample data until the partner share is agreed.
