# Design improvement plan (2026-12-19)

Sources:
- `2026-12-19-proposal.md`
- `principles-and-components.md`
- Owner feedback: keep Alexandria (look A). Too much text, too many big sentences and too few symbols make screens crowded. Show information visually, but find a balance: no icon dump and no hard shrinking.

## 1. Screen recipe (every screen in all three products)
1. **One headline:** number first or 3-4 words. It is the only loud element.
2. **One visual for the state:** a stepper, bar, ring, map or photo.
3. **One short line of detail:** icon + word or a number with a unit.
4. **One main action** at the bottom, in reach of one hand.

Everything else is folded behind a tap. Order of preference for any fact:
1. A shape with a word on it.
2. A number with its unit.
3. One short line.
4. A folded detail.

A symbol is never shown alone.

## 2. Type (Alexandria kept)
- Headline 20/600. The one big number 36/700. Body 15/400. Secondary 13/400 in ink-2. Labels 12.
- Bold only for the headline and the number.
- Line height 1.6 for body; letter-spacing 0.
- Word budget: under 25 visible words on a phone card, and no sentence longer than 6 words.

## 3. Space and surfaces
- 8-based spacing: 8 inside a group, 24 between groups.
- Two surface levels:
  - the paper ground with plain rows and soft dividers;
  - one white surface for the thing acted on.
- No coloured icon tiles. No cards inside cards.

## 4. Component kit (shared by the apps and the dashboard)
- **Labelled stepper** (fills right to left): the order's stages.
- **Route progress bar** with the rider as the tracker: distance and time.
- **Price stack:** the total, with a two-segment bar (goods + delivery) under it.
- **Ring timer around an avatar:** waiting for an answer; a badge tick or cross shows the answer.
- **Status dot + word:** one status code, the same in the list, on the map and in the detail.
- **Photo thumbnail with a tick badge:** receipts.
- **Pictogram tiles with 1-2 words:** problems and categories.
- **Swipe-to-confirm:** only for the purchase and the handover.
- **Undo bar inside the button:** shrinks over 5 s.
- **Offline strip:** a cloud-off icon with a count of waiting steps.
- **Number-first card:** a big number with a small label (dashboard totals). Bars and small multiples for comparisons, never pies or gauges.
- **Live notification** (Android 16 ProgressStyle, ongoing notification on older Android): tracking and the price request with "وافق / مش موافق".
- **Empty states:** the rider illustration and one line.

## 5. Roll-out
1. Mockup: the courier app (design/courier-v8) with this recipe and kit. Owner approval.
2. The customer app screens (home, request, tracking, price approval) in the same mockup style. Owner approval.
3. Build: a shared component kit in core/designsystem, then the courier flow, then the customer screens.
4. Dashboard: a mockup with the same kit (number-first totals, status dots, small multiples of couriers, a demand map), then the build.
5. Full emulator run, fixes, then the APKs.

## 6. Check
- The five-second test on each screen: someone looks for 5 s and tells the state and the next action.
- Outdoor contrast: body text at least 7:1 on the courier app.
- Checked at 360 wide with the largest system font.
