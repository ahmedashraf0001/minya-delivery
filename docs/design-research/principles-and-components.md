# Principles and components: showing information visually (2026-12-19)

Problem: our screens lean on sentences. Many are large, and few symbols carry meaning, so users cannot tell what to read first. The owner wants information shown visually without icons everywhere and without shrinking text hard. This file does not repeat `2026-12-19-proposal.md` (type face, scale, spacing, surfaces) and respects `docs/VISUAL_RULES.md`: the one yellow field, the rider, teal progress, no cards inside cards, state never by colour alone, Arabic RTL.

Conventions:
- "Sourced" means a URL I opened or saw in search results. Those sources are mostly summaries of the source, not full reads. Where only a snippet or a secondary article supported a claim, I say so.
- "Inference" means my own reasoning for our product. It has not been tested by anyone.
- Not found: NN/g's own text on Gestalt, a Material 3 detent spec, Baymard's stepper research (paywalled), and design write-ups for Talabat, Glovo, Careem Captain trip screens, Grab and Bolt. Those are marked where used.

Core idea, in one line (inference, built from the findings below): the research does not say "fewer words, more icons". It says: make one thing stand out, group the rest by space, and give every symbol a word next to it. Replace sentences with a *shape that has a word on it*: a stepper with 4 labelled stops, a bar with a number, a dot with a name. The text stays and gets shorter. The icon never stands alone.

---

## 1. Principles (18)

**P1. Users scan; they do not read.**
- Principle: on the web and on phones, people scan in an F-like shape and miss content that is not at the left edge of lines or in the first lines. This happens most when there is no formatting cue.
- For us: start every line with the word that carries the information, put the verb or the number first, and mirror the F to the right edge in RTL. The mirroring is inference, because I found no eye-tracking study of Arabic scanning, only a practitioner claim. Never rely on the second sentence.
- Source: https://www.nngroup.com/articles/f-shaped-pattern-reading-web-content/ (RTL mirroring: practitioner claim at https://www.freecodecamp.org/news/designing-for-the-arab-user-basic-arabic-ux-for-business-6ff29d4c7c60/)

**P2. Glanceability: design the first second, then let detail follow.**
- Principle: Apple's Live Activities guidance says to show only what people need at a glance, prioritise concisely, and let a tap open the detail. It also says to use large, heavier text and use small text sparingly.
- For us: each screen gets one "glance line" (a state and a number, such as the minutes left). Everything else is under it. It means better hierarchy, not smaller text.
- Source: https://developer.apple.com/design/human-interface-guidelines/live-activities

**P3. Drivers and couriers on the move: 2 seconds per glance.**
- Principle: NHTSA's voluntary guideline is no more than 2 seconds for one glance and about 12 seconds total per task. Google's car guidance says content should be readable in 2 seconds. Researchers note there is no reliable benchmark, so treat it as a target.
- For us: the courier trip screen has one state, one next action, one number. Hold the thumb-reach buttons at the bottom. Courier trip screens that need more than a glance should be a voice or audio cue, not more text (inference).
- Source: https://developers.google.com/cars/design/design-foundations/interaction-principles (NHTSA figures summarised at https://www.daytondailynews.com/classifieds/cars/two-second-rule-for-distracted-driving-can-mean-life-death/HaFGBZI4KzCmUs3EX4ee3O)

**P4. One hand, one thumb.**
- Principle: Hoober observed about 1,300 people: 49% one-handed, 36% cradled with one tapping thumb, 15% two thumbs. Later authors say the "thumb zone" is not fixed and should not be relied on alone.
- For us: primary actions live at the bottom, within reach (already a rule). Do not put critical controls only at the top corners. Treat this as a tendency, not a law.
- Source: https://alistapart.com/1-2-phone-grips-jpg/ and https://addyosmani.com/blog/touch-friendly-design/ (the second is the caveat)

**P5. Recognition over recall.**
- Principle: Nielsen's heuristic 6: make objects, actions and options visible so users do not remember things from one screen to the next.
- For us: show the order's shop, address and amount on the screens where they are needed, as a compact "order strip", instead of asking people to remember the previous step. A visual strip of the shop badge plus the amount beats a sentence repeating them.
- Source: https://uxdesign.cc/jakob-nielsens-sixth-usability-heuristic-for-user-interface-design-ac88e7d58ec (secondary article; I did not reach the NN/g page)

**P6. Cognitive load: cut extraneous load, not content.**
- Principle: extraneous load is effort caused by how information is presented, and it draws on the same limited working memory as the task. Designers control it.
- For us: this is the plain reason why "crowded" and "empty" are both wrong. Remove what presents the same thing twice (a sentence plus a badge that say the same). Keep what the task needs.
- Source: https://www.siteimprove.com/blog/design-principles-that-reduce-cognitive-load/ (secondary; no NN/g page found)

**P7. Hick's law and chunking.**
- Principle: decision time grows with the number of choices, and information is easier when broken into meaningful groups (the phone number 3-3-4 example).
- For us: at most 3 actions visible per screen state; group numbers into chunks (a price breakdown as 3 lines, not 7). Dashboard rows: 3 to 4 facts, in a fixed order.
- Source: https://lawsofux.com/ (the index page); summary at https://www.uxdesigninstitute.com/blog/wp-content/uploads/2024/04/UX-Design-Institute-UX-Laws-Cheat-Sheet-1.pdf

**P8. Gestalt: proximity and common region replace borders and boxes.**
- Principle: items close together group; items inside one clearly bounded area group. These two can replace lines and cards.
- For us: this supports the proposal's "proximity replaces borders". One white surface for the thing acted on is a common region; a second box inside it is not needed.
- Source: https://lawsofux.com/ (law of common region); grouping research in https://pubmed.ncbi.nlm.nih.gov/22845751/

**P9. Pre-attentive attributes: use length and position for numbers, colour as a second cue.**
- Principle: NN/g says length and 2D position are the most accurate for quantities. Area and angle (pies, donuts, radial gauges) make magnitudes hard to judge. Do not use colour to show magnitude; use colour as a secondary cue for categories, combined with shape, borders or grouping.
- For us: a progress ring is fine for "time left until offer expires" (one value, one glance) but not for comparing couriers. Use bars for comparing. Dashboard load per courier: bars, not donuts.
- Source: https://www.nngroup.com/articles/dashboards-preattentive/

**P10. Size, colour, shape and containment make the key element findable.**
- Principle: Google's research (46 studies, 18,000+ participants, eye-tracking in a lab study of 10 apps) found key elements were spotted up to 4x faster in M3 Expressive. Levers: colour, size, shape, containment. Users 45+ matched younger users in fixation time. The same page warns that breaking familiar patterns and removing text labels hurt usability, and that a strong minority preferred calmer design.
- For us: the main button and the one yellow field are already this. The lesson is to use *one* loud thing, and not to make every card loud. The figures are Google's own report, not a peer-reviewed paper.
- Source: https://design.google/library/expressive-material-design-google-research

**P11. Icons need a visible text label; very few icons are universal.**
- Principle: NN/g: only a few icons are universal (home, print, search). Labels should be visible at all times, not on hover. A "5-second rule": if you cannot think of an icon in 5 seconds, it probably will not communicate. In an NN/g test, no one clicked an obscure clock icon.
- For us: do not add unlabelled icons. Pair every symbol with a 1 to 2 word label, or place it inside a shape that already has a word (a chip, a step). Keep custom icons simple and schematic, and test recognition with 5 people in Minya.
- Source: https://www.nngroup.com/articles/icon-usability/

**P12. Pictures are remembered better than words, but that is not a licence to drop text.**
- Principle: NN/g on the picture-superiority effect: pictures are remembered better, but the effect shrinks if images are similar or not viewed long enough, and some designers wrongly use it to justify icons without labels. A few relevant high-quality visuals beside text help comprehension and memory.
- For us: this supports the owner's "visualisation beats writing" in a measured way: a picture *with* a word. Our flat cut-out scenes per state already fit. Keep them distinct from each other (a different object per state).
- Source: https://www.nngroup.com/articles/picture-superiority-effect/

**P13. Progressive disclosure, at most two levels.**
- Principle: defer rarely used detail to a secondary screen. Designs beyond two disclosure levels typically have low usability.
- For us: summary line, then one fold or sheet. Never a sheet that opens a sheet. This already matches "details folded".
- Source: https://www.nngroup.com/videos/progressive-disclosure/ (NN/g page); the two-level claim comes from the ixdf summary at https://ixdf.org/encyclopedia/progressive_disclosure.html

**P14. Microcopy: clear, concise, then character.**
- Principle: NN/g's three Cs in that priority order; concision makes sure busy users read it and that key words are not cut by truncation. I found no NN/g word-count rule.
- For us: write the Arabic with the number or the verb first, drop the filler, and design for truncation: the essential word must be in the first 15 to 20 characters (inference on the number). Arabic can lengthen when it is formal (inference).
- Source: https://www.nngroup.com/articles/3-cs-microcopy/

**P15. Do not use colour alone; contrast for sunlight.**
- Principle: WCAG 1.4.1 says colour must not be the only carrier of meaning, and 1.4.3 asks 4.5:1 for text (3:1 for non-text UI parts). Google and Apple both name bright sunlight as a real reduced-vision case. A dark mode does not make a design pass on its own. One source suggests aiming above the minimum for outdoor apps.
- For us: couriers are outdoors. Check yellow, teal and grey states at full brightness. Each state gets a word or a shape too (this is already in the rules). Aim for 7:1 on courier body text (inference, from one non-WCAG source).
- Source: https://www.deque.com/blog/use-of-color/ and https://support.google.com/accessibility/android/answer/7158390

**P16. Data-ink: every mark should carry data.**
- Principle: Tufte's data-ink ratio asks you to remove non-data ink and redundant ink within reason. Chartjunk is decoration that carries nothing. Sparklines are small, axis-free, with a data-ink ratio of nearly 1. Small multiples repeat the same small chart so that comparison is easy.
- For us: dashboard charts get no gradient fills, no 3D, no heavy grids. One tint plus one accent. Repeat the same small chart per courier (small multiples) instead of one chart with many lines.
- Source: https://faculty.cc.gatech.edu/~stasko/7450/12/Notes/tufte.pdf (lecture notes on Tufte, not the book)

**P17. Wait feedback by duration.**
- Principle: NN/g response-time limits: 0.1 s, 1 s, 10 s. A skeleton is for a full-page load under about 10 s. Use a percent-done indicator for longer waits.
- For us: our rider loader is the loading identity. A skeleton shape is better for lists. For long waits, such as "looking for the nearest courier", show a time-based indicator with a real limit (inference on the exact use).
- Source: https://nngroup.com/articles/skeleton-screens/

**P18. RTL: mirror the layout; keep numbers LTR; fill progress in reading direction.**
- Principle: mirror layout and direction-bearing icons, not every icon. Progress bars fill in the direction of reading. Digits stay left to right. Do not talk about "left/right" in specs; say "start/end".
- For us: steppers run right to left, bars fill from the right edge, and a "back" arrow points right. Western digits stay, as our rules say.
- Source: https://developer-rno.apple.com/design/human-interface-guidelines/foundations/right-to-left and https://spectrum.adobe.com/page/bi-directionality

---

## 2. Components catalogue (22)

For each: what it shows, where, rules, source. C = courier app, U = customer app, D = dashboard.

**K1. Stepper / tracker with labelled stops**
- Shows: where an order is among 4 to 5 fixed states.
- Use: U tracking (top of the screen), C trip header (stop 2 of 4), D row mini-stepper.
- Rules: max 5 stops; each stop has a 1-word label; done = filled teal plus tick, now = ink ring plus word, next = grey. Fills right to left. Use it only where it clarifies a journey; elsewhere it is clutter. Do not use a stepper for something with no fixed order.
- Source: https://baymard.com/blog/progress-indicator-ui-ux (the "clutter" principle; Baymard's stepper research for tracking is paywalled, so the transfer to tracking is inference). Android's version: https://developer.android.com/develop/ui/compose/notifications/progress-centric

**K2. Segmented route bar (points and segments)**
- Shows: a journey as segments (to shop, shopping, to customer) with milestone points, and a tracker icon (the rider) at the real position.
- Use: U tracking and the notification; C trip header; D active-order row.
- Rules: segments reflect real elapsed state, not a fake timer. A change in conditions may change segment colour AND the text. Name the rider as the tracker (our silhouette).
- Source: https://developer.android.com/develop/ui/compose/notifications/progress-centric

**K3. Progress ring with a number inside**
- Shows: one value that runs out (offer expiry, wait limit).
- Use: C offer card, D wait-over-limit badge.
- Rules: one value only; the number in the centre carries the exact figure (the ring is not read for precision); turns red with a word at the limit. Use a bar to compare many (P9).
- Source: https://www.nngroup.com/articles/dashboards-preattentive/ (angle and area are weak for magnitude)

**K4. Stacked / segmented bar (proportion of one total)**
- Shows: breakdown of one total (price = items + fee; courier load = busy / free).
- Use: U receipt line, D load per zone or shift, D courier float.
- Rules: horizontal; at most 4 segments; the legend sits on the segments or directly below; same height for related bars.
- Source: https://docs.stripe.com/stripe-apps/patterns/chart-layout (MeterChart: "what is the breakdown of this total?")

**K5. Sparkline next to a number**
- Shows: direction of a series without axes.
- Use: D KPI cards (orders per hour, average wait), D courier detail; not on phones for couriers (inference).
- Rules: shape, not values; the number is above it; one colour; no axes; do not use where exact reads are needed.
- Source: https://docs.stripe.com/stripe-apps/patterns/chart-layout

**K6. Number-first card (big number + small label)**
- Shows: one fact: the amount, minutes, distance, count.
- Use: U price and ETA; C amount to collect; D top of the list.
- Rules: number 36 (our one large number) plus 14 label *below or beside*; unit stays next to it (ج.م, د); one per card; no sentence under it. Stripe's layout: the headline value goes above the chart so the answer comes first.
- Source: https://docs.stripe.com/stripe-apps/patterns/chart-layout

**K7. Status dot + word (pill with a shape)**
- Shows: state of a row (waiting, on the way, late).
- Use: D rows, C order list, U order list.
- Rules: a dot or shape unique per state plus a word; Onfleet shows status as colour in the sidebar, on the map, and in the detail, which means the same code appears in all three places. Keep only 4 to 5 states; the other info goes in the detail.
- Source: https://support.onfleet.com/hc/en-us/articles/20509786766228-Task-Status (from search results; I could not open the page)

**K8. Avatar badge (shop or courier mark)**
- Shows: who, in one glance, without a name line.
- Use: C pickup and customer cards; U courier card; D list rows and map tags.
- Rules: shop logo or a coloured letter; courier = a numbered rider chip (we already number couriers); the name still sits next to it. Not an extra icon, a replacement for repeating "من محل X".
- Source: inference. Careem-style and Onfleet-style rows use avatars; I did not find a source that tested them.

**K9. Chips (choice) and badges (status)**
- Shows: chips are interactive (filter, pick an option); badges are not interactive (status, count).
- Use: D filters; U request options; D status badges.
- Rules: chip = tap target at least 48 high; badge = no tap. Do not mix. Count badges: up to 2 digits or a dot. Too many badges on every row dilutes them.
- Source: https://ix.siemens.io/docs/components/badge/guide and https://mobbin.com/glossary/badge

**K10. Pictogram grid (n of m)**
- Shows: a small count as shapes: 3 of 5 items bought; 2 of 3 stops done.
- Use: C shopping list progress; U "2 of 3 items found".
- Rules: up to about 8 marks; filled vs empty; the number in words next to it; not for large counts (use a bar).
- Source: inference.

**K11. Swipe-to-confirm button**
- Shows: a high-stakes, hard-to-undo step: "delivered", "cash collected".
- Use: C arrival and handover only.
- Rules: only for rare consequential actions; a high threshold, haptic on commit; the label states the consequence ("اسحب لتأكيد التسليم"), not just "confirm"; always have an accessible alternative (a plain tap with a confirm step). Do not use for routine taps. No study I found proves it reduces accidental taps.
- Source: https://vp0.com/blogs/swipe-to-approve-ai-action-swiftui (a blog, so low authority); swipe expectations: https://www.nngroup.com/articles/contextual-swipe/

**K12. Countdown / timer chip**
- Shows: time left or time waited.
- Use: C offer (ring + number), D wait since request, U courier waiting at the door.
- Rules: tabular digits; mm:ss only under 10 minutes, otherwise "12 د"; shows a state change at the limit (colour + word); stop when screen hidden.
- Source: inference. Apple's HIG also uses a live timer in the minimal Live Activity: https://developer.apple.com/design/human-interface-guidelines/live-activities

**K13. Map with route progress**
- Shows: where the courier is and how far they have left.
- Use: all three.
- Rules: as in our map rules. Add a line under the map with the distance and ETA as two number-first cards. Just Eat's order-tracking redesign reduced map information and added more reassuring status, according to the search summary. I could not open the article.
- Source: https://medium.com/jetux/redesigning-our-global-order-tracking-experience-1f0fd7c91418 (from a search summary; page returned 403)

**K14. Live notification / Live Update / Live Activity**
- Shows: the order's state when the app is closed.
- Use: U (order), C (current trip).
- Rules: Android 16 ProgressStyle: title + time of arrival + a segmented bar with a vehicle icon. Apple: show only what is needed at a glance, large heavier text, one control at most, end it when the task ends (stay on the lock screen 15 to 30 min for a summary), update only when content changes, alerts only for essentials. Zomato moved tracking to the lock screen because people opened the app 3 to 5 times to check (a Dribbble case, from search).
- Source: https://developer.android.com/develop/ui/compose/notifications/progress-centric and https://developer.apple.com/design/human-interface-guidelines/live-activities

**K15. Bottom sheet with detents**
- Shows: supplementary info over a still-visible map.
- Use: U tracking (peek: ETA + courier; half: details), C trip.
- Rules: NN/g: for short interactions and a few options; not for lengthy content; visible Close, not just a grab handle; support Back; never stack sheets; nonmodal when the map matters, modal when a decision must be made. I did not find an official Material detent spec; the 3-stop (peek, half, full) setup comes from a library doc and our practice.
- Source: https://www.nngroup.com/articles/bottom-sheet/

**K16. Empty state with illustration**
- Shows: why it is empty and what to do next.
- Use: all lists.
- Rules: a plain message plus one action; replace the element that would appear; a blank screen leaves people unsure whether it is loading or broken. One of our scenes, one line, one button.
- Source: https://nngroup.com/articles/empty-state-interface-design (from search; partial) and https://carbondesignsystem.com/patterns/empty-states-pattern/

**K17. Skeleton screen**
- Shows: the shape of a list or card while loading.
- Use: lists in D and the order list in the apps (the rider loader remains for a whole-screen wait).
- Rules: for waits under about 10 s and full-page loads only; keep the same height as the final state so nothing jumps (Stripe: use the same height for loading, error, empty and populated).
- Source: https://nngroup.com/articles/skeleton-screens/ and https://docs.stripe.com/stripe-apps/patterns/chart-layout

**K18. Snackbar with Undo (and toast without)**
- Shows: confirmation of a reversible action.
- Use: C "marked as bought", D "courier changed", U cancel pending.
- Rules: a snackbar can carry Undo; with an action it should stay longer; a toast only informs. Prefer Undo to a confirmation dialog for reversible actions. Money-moving actions do not get Undo; they get a clear confirm and a record.
- Source: https://material.io/components/snackbars and https://developer.android.com/develop/ui/compose/components/snackbar

**K19. Price / receipt breakdown visual**
- Shows: where the money goes and what the person gets or pays.
- Use: U price approval and receipt; C earnings (only when the share is agreed, per our rules); D review tray.
- Rules: 1 total (number-first) + a stacked bar + 3 lines max (items, delivery, extra); the difference that matters in colour AND a word ("أعلى من الميزانية"). Careem's Captain receipt was misread by most of the Captains in Netguru's research, so the receipt is a known failure spot. Netguru's page does not show the redesign.
- Source: https://www.netguru.com/featured/careem-captain-product-design

**K20. Price-agreement notification (our new flow)**
- Shows: price to approve, as a notification card with the amount and two buttons.
- Use: U.
- Rules: apply K6 and K19: the amount as the big number, the budget shown as a bar with a marker, two buttons only (accept, decline); expires as a timer chip. Inference from the owner's request.
- Source: inference; the notification form follows Apple's "one control" rule and Android's actions guidance (links in K14).

**K21. Small multiples of couriers (heat strip or mini-bars)**
- Shows: load and state of all couriers in one view.
- Use: D.
- Rules: the same small chart per courier, same scale, sorted by a stated rule; one accent colour for "needs attention". Do not reduce to one chart with many lines.
- Source: Tufte's small multiples (https://faculty.cc.gatech.edu/~stasko/7450/12/Notes/tufte.pdf); the dispatch application is inference.

**K22. Zone heat tint (heatmap) on the dashboard map**
- Shows: where orders or waiting concentrate.
- Use: D map only.
- Rules: sequential single hue, not rainbow; colour is never the only cue (NN/g: do not use colour for magnitude), so add the number on hover or beside the zone. Flat tint under our flat map. Inference; no source found for dispatch heatmaps beyond Onfleet's map overlays (https://onfleet.com/blog/utilizing-map-overlays-with-onfleet/, from search only).

---

## 3. Real-product patterns (12)

1. **Android Live Updates / ProgressStyle (Google).** Notification with ETA, a segmented bar, milestone points, and a vehicle tracker image. Borrow: our rider silhouette as the tracker; segments for the 3 legs. https://developer.android.com/develop/ui/compose/notifications/progress-centric
2. **Apple Live Activities (HIG).** Compact, minimal, expanded, lock screen; minimal shows the remaining time instead of a logo; layout height grows as information arrives (a rideshare example while locating the driver). Borrow: the "looking for the nearest courier" state starts small and grows when a courier is found. https://developer.apple.com/design/human-interface-guidelines/live-activities
3. **Zomato Live Activities.** The reason it was built: users opened the app 3 to 5 times to check the status. Borrow: measure how often our customers open the order screen, and treat it as the signal for a notification surface. Source is a Dribbble case; weak. https://dribbble.com/shots/19855562-Live-Activities-on-Zomato-App
4. **Swiggy Live Activity and Dynamic Island.** A Swiggy design article on constraints. I could not open it (403), so there is nothing to claim beyond its existence. https://medium.com/swiggydesign/designing-with-constraints-live-activity-and-dynamic-island-71271c454bcb
5. **Just Eat Takeaway order tracking.** From a search summary: the ETA and order updates are the core; fewer map details; reassurance; a problem found with enlarged system fonts on the old screen. Borrow: ETA as the headline; test with the largest font (already our rule). https://medium.com/jetux/redesigning-our-global-order-tracking-experience-1f0fd7c91418
6. **Uber driver app (2018 redesign).** An earnings tracker at the top for a glance, and a status bar with nearby market conditions; designed with drivers over 100,000+ trips of beta feedback. Borrow: a courier's day tracker (done today / goal) at the top of home, only when the pay model allows it. https://www.uber.com/newsroom/new-driver-app
7. **Uber navigation maps for ridesharing.** From a search summary: the team wanted the most glanceable view of manoeuvre instructions. I could not open the article (403). Borrow: de-emphasise map detail that does not matter to the current question (our "drop vs rider" rule already does). https://medium.com/uber-design/designing-the-latest-generation-of-uber-navigation-maps-built-for-ridesharing-de3ede031ce1
8. **DoorDash Dasher app.** Bigger map and a simpler home screen; a real-time earnings button showing progress during a dash; each delivery's pay split (base vs tip) shown right after finishing; a weekly goal tracker in 2026. Borrow: the base-vs-extra split as a two-part bar after delivery, once our share model is agreed. https://about.doordash.com/en-us/news/delivering-a-better-experience-for-dashers and https://dasher.doordash.com/en-us/blog/earnings-goal-tracker
9. **Instacart Shopper app.** Map-first home with a five-tab bar; batch list rows show the number of orders and whether shopping, delivering or both, before accepting; GPS, internet and rating status can be checked in the app. Borrow: the offer card shows "what you will do" as shapes (shop, deliver) before accept; a system-health row (GPS, internet) for the courier. https://company.instacart.com/shopper-community/streamlining-and-updating-the-shopper-app
10. **Careem Captain.** In-app "stories" for communication that a Captain can revisit when they could not look while driving; the receipt that Captains misread. Borrow: reachable replay of any important message; test receipts with real couriers. https://engineering.careem.com/posts/embracing-emerging-tech-trends-with-inappstory and https://www.netguru.com/featured/careem-captain-product-design
11. **Onfleet dashboard.** Task status shown as a colour in the sidebar, on the map and in the detail; tasks are pins; on-duty drivers are circles with a subtle flashing animation; a Command Center with per-route progress. Borrow: one status code used in all three places (list, map, detail); courier circle states. https://support.onfleet.com/hc/en-us/articles/20509786766228-Task-Status (from search; the page did not load for me)
12. **Stripe dashboard patterns.** Headline value above the chart; sparkline beside a KPI; same-height charts in a row; same-height loading, error and empty states; max 3 charts per row. Borrow: all of it for the office dashboard. https://docs.stripe.com/stripe-apps/patterns/chart-layout

Not found: Talabat, Glovo, Google Maps navigation, Grab, Bolt and Linear. Grab, Bolt and Careem Captain trip screens only turned up portfolio-level case studies, which I did not rely on. I make no claim about how they show state.

---

## 4. Pitfalls (8)

1. **Icon-only ambiguity.** Heart and star mean different things across sites, and an unlabelled clock icon got zero clicks in an NN/g test. Google's own research found that removing text labels from email actions hurt usability. Fix: label every symbol (P11). https://www.nngroup.com/articles/icon-usability/ and https://design.google/library/expressive-material-design-google-research
2. **Mystery-meat navigation and hidden navigation.** NN/g found hidden menus used in only 27% of cases on desktop, nearly half as often as visible ones; its mobile advice is visible or combination navigation. Our three labelled bottom tabs are right. Do not hide key actions behind an unlabelled icon. https://www.nngroup.com/articles/hamburger-menus/
3. **Replacing text with images because "pictures are remembered".** NN/g names this misuse of the picture-superiority effect, and similar-looking icons cancel the effect. Fix: distinct scenes, picture plus word. https://www.nngroup.com/articles/picture-superiority-effect/
4. **Colour-only state.** Fails WCAG 1.4.1, and washes out in sunlight. NN/g: do not use colour for magnitude; combine with shape, border or grouping. Fix: a word or shape on every state. https://www.nngroup.com/articles/dashboards-preattentive/ and https://www.deque.com/blog/use-of-color/
5. **Too many badges.** Badges on every element overwhelm and lose their effect; a status indicator is redundant where text already says the state. Fix: badge only the exception (late, needs review), not the normal state. https://mobbin.com/glossary/badge and https://composedesign.ila.cegid.com/development/components/status-indicator
6. **Chart junk and the wrong chart.** Pies, donuts, treemaps and radial gauges make magnitudes hard to read; 3D distorts. Tufte: remove non-data ink. Fix: bars and lines; a bullet bar instead of a gauge. https://www.nngroup.com/articles/dashboards-preattentive/
7. **A fake or stale progress display.** Android's guidance says to update progress to reflect the real journey; Apple says update only when content changes and end the activity when the task ends. A fake timer harms trust. Our map rule "never fake movement" extends to steppers and bars. https://developer.android.com/develop/ui/compose/notifications/progress-centric and https://developer.apple.com/design/human-interface-guidelines/live-activities
8. **Stacked or hard-to-dismiss sheets, and too many levels.** NN/g's pitfalls for bottom sheets: no clear dismiss, stacking, covering needed content. Disclosure beyond two levels loses people. Also the opposite failure: an expressive, loud design that every element competes in, which a strong minority of Google's test participants disliked. https://www.nngroup.com/articles/bottom-sheet/

---

## 5. How this answers "crowded vs empty" (inference)

- Crowded comes from many equal-weight sentences. Empty comes from removing the sentences and leaving nothing in their place.
- Fix pattern: *per screen, one number-first headline, one visual (stepper, bar, ring or map) that says the state, one line of words, one action.* The visual takes the room that the removed sentences left, so the screen is not empty, and the words get shorter, not smaller.
- Order of preference for any piece of information: (1) a shape with a word on it, (2) a number with a unit, (3) one short line, (4) a folded detail. A symbol alone is never an option.
- Test: five people in Minya, five seconds per screen; ask what state it is and what to do next. This is the same check NN/g suggests for icon recognisability, applied to whole screens (inference).
