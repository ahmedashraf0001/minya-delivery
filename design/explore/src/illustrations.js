// Custom Editorial SVG Illustration System for Meshwar
// Consistent bold construction: confident closed shapes, 2-3 tones, directional lighting from one side.
// Adapts automatically between Direction A (sunlit morning) and Direction B (headlight-lit night) via CSS vars.

export const ILLUSTRATIONS = {
  // 1. Signature Rider & Delivery Motorcycle (Side View, facing left for RTL forward motion)
  riderMotoSide: `
<svg class="il-svg il-rider" viewBox="0 0 240 150" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="riderBeamGrad" x1="56" y1="76" x2="0" y2="76" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFC629" stop-opacity="0.42"/>
      <stop offset="55%" stop-color="#FFC629" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#FFC629" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <!-- Night headlight cone (softly feathered, visible in Direction B) -->
  <path class="il-beam" d="M54 71 L0 42 L0 116 L54 83 Z" fill="url(#riderBeamGrad)"/>
  <!-- Ground contact shadow -->
  <ellipse cx="122" cy="134" rx="86" ry="8" fill="var(--il-shadow)"/>

  <!-- Rear Wheel -->
  <circle cx="172" cy="108" r="24" fill="var(--il-ink)"/>
  <circle cx="172" cy="108" r="14" fill="var(--il-metal)"/>
  <circle cx="172" cy="108" r="6" fill="var(--il-ink)"/>

  <!-- Front Wheel -->
  <circle cx="62" cy="108" r="24" fill="var(--il-ink)"/>
  <circle cx="62" cy="108" r="14" fill="var(--il-metal)"/>
  <circle cx="62" cy="108" r="6" fill="var(--il-ink)"/>

  <!-- Exhaust & Engine Block -->
  <path d="M118 112 L182 104 L184 112 L120 120 Z" fill="var(--il-metal-dark)"/>
  <rect x="96" y="88" width="46" height="24" rx="8" fill="var(--il-ink)"/>
  <rect x="104" y="94" width="26" height="12" rx="4" fill="var(--il-metal-dark)"/>

  <!-- Rear Delivery Box (bold signature silhouette) -->
  <rect x="148" y="42" width="52" height="44" rx="9" fill="var(--il-box)"/>
  <!-- Directional shade on right/bottom side of box -->
  <path d="M188 42 H191 C196 42 200 46 200 51 V77 C200 82 196 86 191 86 H148 V78 H184 C187 78 188 76 188 73 V42 Z" fill="var(--il-box-shade)"/>
  <!-- Box lid seam & latch -->
  <path d="M148 56 H200" stroke="var(--il-ink)" stroke-width="3"/>
  <rect x="169" y="52" width="10" height="8" rx="2" fill="var(--il-ink)"/>
  <!-- Tail light -->
  <rect x="197" y="64" width="5" height="11" rx="2" fill="#C62828"/>

  <!-- Motorcycle Chassis & Tank -->
  <path d="M74 82 C88 68 112 68 134 78 L158 80 L152 94 L106 96 L84 102 Z" fill="var(--il-body)"/>
  <path d="M84 74 C96 66 114 66 126 74 L118 82 L82 82 Z" fill="var(--il-body-hi)"/>
  <!-- Rear rack bar -->
  <path d="M142 86 L194 86" stroke="var(--il-ink)" stroke-width="5" stroke-linecap="round"/>

  <!-- Front Fork, Fender & Headlight -->
  <path d="M80 56 L62 108" stroke="var(--il-metal)" stroke-width="7" stroke-linecap="round"/>
  <path d="M40 94 C44 82 58 78 72 84" stroke="var(--il-body)" stroke-width="7" stroke-linecap="round"/>
  <!-- Headlight housing + lit lens -->
  <path d="M56 68 H70 C74 68 77 71 77 75 C77 79 74 82 70 82 H56 Z" fill="var(--il-ink)"/>
  <ellipse cx="55" cy="75" rx="4.5" ry="7" fill="var(--il-lamp)"/>

  <!-- Rider Legs & Boot -->
  <path d="M126 74 L104 94 L112 114" stroke="var(--il-pants)" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M104 114 H122 C125 114 127 116 127 119 H102 Z" fill="var(--il-ink)"/>

  <!-- Rider Torso (confident leaning posture) -->
  <path d="M110 46 C118 42 134 45 140 58 L144 80 L118 82 L106 60 Z" fill="var(--il-jacket)"/>
  <path d="M110 46 C117 43 126 44 131 50 L120 76 L108 60 Z" fill="var(--il-jacket-hi)"/>

  <!-- Rider Arm gripping handlebars -->
  <path d="M116 54 L94 64 L78 58" stroke="var(--il-jacket-hi)" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="77" cy="57" r="5.5" fill="var(--il-ink)"/>

  <!-- Rider Helmet (profile visor — no cartoon face) -->
  <path d="M104 34 C104 20 116 12 128 14 C139 16 144 26 141 38 C139 45 130 48 118 47 C109 46 104 42 104 34 Z" fill="var(--il-helmet)"/>
  <path d="M108 24 C114 16 124 14 132 16 C125 18 116 24 113 33 Z" fill="var(--il-helmet-hi)"/>
  <!-- Tinted Visor -->
  <path d="M104 28 L120 27 C122 27 123 29 123 32 C123 36 120 38 116 38 L104 37 Z" fill="var(--il-ink)"/>
  <!-- Visor glint -->
  <path d="M108 31 L115 31" stroke="var(--il-lamp)" stroke-width="2" stroke-linecap="round"/>
</svg>`,

  // 2. Bread & Food ("أكل") — Baladi loaves + folded bakery paper bag
  food: `
<svg class="il-svg" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="beamFood" cx="38%" cy="46%" r="54%">
      <stop offset="0%" stop-color="#FFC629" stop-opacity="0.26"/>
      <stop offset="65%" stop-color="#FFC629" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#FFC629" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle class="il-beam" cx="50" cy="58" r="54" fill="url(#beamFood)"/>
  <!-- Paper bakery wrap behind -->
  <path d="M56 18 L98 28 L88 94 L46 86 Z" fill="var(--il-paper)"/>
  <path d="M78 23 L98 28 L88 94 L68 90 Z" fill="var(--il-paper-shade)"/>
  <path d="M59 34 L91 41" stroke="var(--il-accent)" stroke-width="5" stroke-linecap="round"/>
  <!-- Bottom Baladi Loaf -->
  <ellipse cx="48" cy="76" rx="34" ry="18" fill="var(--il-bread-dark)"/>
  <ellipse cx="46" cy="72" rx="32" ry="16" fill="var(--il-bread)"/>
  <!-- Top Baladi Loaf -->
  <ellipse cx="52" cy="56" rx="33" ry="18" fill="var(--il-bread-dark)"/>
  <ellipse cx="50" cy="52" rx="31" ry="15" fill="var(--il-bread-hi)"/>
  <!-- Crust score marks -->
  <path d="M36 47 C44 45 54 45 62 48" stroke="var(--il-bread-dark)" stroke-width="3" stroke-linecap="round"/>
  <path d="M32 54 C42 52 54 53 66 56" stroke="var(--il-bread-dark)" stroke-width="2.5" stroke-linecap="round"/>
  <!-- Warm sesame / flour accents -->
  <circle cx="42" cy="49" r="2.2" fill="var(--il-paper)"/>
  <circle cx="56" cy="49" r="2" fill="var(--il-paper)"/>
  <circle cx="49" cy="56" r="2" fill="var(--il-paper)"/>
</svg>`,

  // 3. Grocery Bag ("بقالة") — Sturdy market bag with leafy greens & milk bottle
  grocery: `
<svg class="il-svg" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="beamGrocery" cx="44%" cy="48%" r="54%">
      <stop offset="0%" stop-color="#FFC629" stop-opacity="0.26"/>
      <stop offset="65%" stop-color="#FFC629" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#FFC629" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle class="il-beam" cx="54" cy="58" r="54" fill="url(#beamGrocery)"/>
  <!-- Peeking milk bottle -->
  <path d="M62 24 H76 L79 34 V56 H59 V34 Z" fill="var(--il-paper)"/>
  <rect x="61" y="18" width="16" height="7" rx="3" fill="var(--il-accent)"/>
  <!-- Peeking greens -->
  <path d="M34 48 C24 34 28 18 42 20 C48 28 48 40 44 50 Z" fill="var(--il-leaf)"/>
  <path d="M44 48 C42 30 52 16 62 24 C64 34 58 44 52 50 Z" fill="var(--il-leaf-hi)"/>
  <!-- Round citrus peeking -->
  <circle cx="38" cy="48" r="11" fill="var(--il-accent)"/>
  <!-- Kraft Market Bag Body -->
  <path d="M22 48 H88 L93 98 C93 102 90 105 86 105 H24 C20 105 17 102 17 98 Z" fill="var(--il-bag)"/>
  <!-- Side shade plane -->
  <path d="M70 48 H88 L93 98 C93 102 90 105 86 105 H72 Z" fill="var(--il-bag-shade)"/>
  <!-- Folded top cuff & handles -->
  <rect x="20" y="46" width="70" height="12" rx="4" fill="var(--il-bag-hi)"/>
  <path d="M41 46 C41 34 69 34 69 46" stroke="var(--il-ink)" stroke-width="4.5" stroke-linecap="round"/>
  <!-- Bold label band -->
  <rect x="31" y="68" width="32" height="14" rx="4" fill="var(--il-paper)"/>
</svg>`,

  // 4. Spare Parts ("قطع غيار") — Oil filter canister + spark plug + spanner
  parts: `
<svg class="il-svg" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="beamParts" cx="44%" cy="48%" r="54%">
      <stop offset="0%" stop-color="#FFC629" stop-opacity="0.26"/>
      <stop offset="65%" stop-color="#FFC629" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#FFC629" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle class="il-beam" cx="54" cy="58" r="54" fill="url(#beamParts)"/>
  <!-- Solid spanner silhouette behind -->
  <path d="M24 88 L78 28" stroke="var(--il-metal)" stroke-width="11" stroke-linecap="round"/>
  <circle cx="82" cy="24" r="11" fill="var(--il-metal)"/>
  <circle cx="85" cy="21" r="5" fill="var(--il-cutout)"/>

  <!-- Motor Oil Filter Canister -->
  <rect x="22" y="34" width="44" height="62" rx="10" fill="var(--il-ink)"/>
  <!-- Lit left side of canister -->
  <path d="M22 44 C22 38 26 34 32 34 H40 V96 H32 C26 96 22 92 22 86 Z" fill="var(--il-body)"/>
  <!-- Yellow / accent specification band -->
  <rect x="22" y="54" width="44" height="18" fill="var(--il-accent)"/>
  <!-- Top threaded seal -->
  <rect x="28" y="26" width="32" height="10" rx="4" fill="var(--il-metal)"/>
  <rect x="38" y="22" width="12" height="6" rx="2" fill="var(--il-ink)"/>

  <!-- Spark Plug -->
  <rect x="74" y="42" width="16" height="30" rx="5" fill="var(--il-paper)"/>
  <path d="M74 52 H90 M74 58 H90" stroke="var(--il-metal-dark)" stroke-width="2.5"/>
  <rect x="72" y="72" width="20" height="12" rx="3" fill="var(--il-metal)"/>
  <rect x="76" y="84" width="12" height="12" rx="2" fill="var(--il-metal-dark)"/>
  <rect x="79" y="34" width="6" height="9" rx="2" fill="var(--il-metal)"/>
</svg>`,

  // 5. Papers / Stationery ("أوراق") — Crisp folder + document sheet + pen
  papers: `
<svg class="il-svg" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="beamPapers" cx="46%" cy="48%" r="54%">
      <stop offset="0%" stop-color="#FFC629" stop-opacity="0.26"/>
      <stop offset="65%" stop-color="#FFC629" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#FFC629" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle class="il-beam" cx="56" cy="58" r="54" fill="url(#beamPapers)"/>
  <!-- Back folder tab -->
  <path d="M22 24 H54 L62 34 H92 C96 34 98 37 98 41 V92 C98 96 95 99 91 99 H24 C20 99 17 96 17 92 V30 C17 26 19 24 22 24 Z" fill="var(--il-body)"/>
  <!-- Document sheet peeking out -->
  <rect x="28" y="20" width="54" height="62" rx="6" fill="var(--il-paper)"/>
  <path d="M38 35 H70 M38 46 H64 M38 57 H56" stroke="var(--il-metal-dark)" stroke-width="4" stroke-linecap="round"/>
  <!-- Stamp seal -->
  <circle cx="67" cy="56" r="7" fill="var(--il-accent)"/>
  <!-- Front folder pocket -->
  <path d="M17 50 H98 V91 C98 96 94 99 89 99 H26 C21 99 17 96 17 91 Z" fill="var(--il-body-hi)"/>
  <path d="M74 50 H98 V91 C98 96 94 99 89 99 H74 Z" fill="var(--il-body)"/>
  <!-- Bold pen resting diagonally -->
  <path d="M62 86 L96 40" stroke="var(--il-ink)" stroke-width="9" stroke-linecap="round"/>
  <path d="M62 86 L72 72" stroke="var(--il-accent)" stroke-width="9" stroke-linecap="round"/>
</svg>`,

  // 6. Parcel / Anything Else ("حاجة تانية") — Tied box with tape cross
  other: `
<svg class="il-svg" viewBox="0 0 112 112" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="beamOther" cx="46%" cy="48%" r="54%">
      <stop offset="0%" stop-color="#FFC629" stop-opacity="0.26"/>
      <stop offset="65%" stop-color="#FFC629" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#FFC629" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle class="il-beam" cx="56" cy="58" r="54" fill="url(#beamOther)"/>
  <!-- Box Top -->
  <path d="M20 42 L56 26 L94 42 L58 58 Z" fill="var(--il-bag-hi)"/>
  <!-- Box Left Face (lit) -->
  <path d="M20 42 L58 58 V98 L20 82 Z" fill="var(--il-bag)"/>
  <!-- Box Right Face (shaded) -->
  <path d="M58 58 L94 42 V82 L58 98 Z" fill="var(--il-bag-shade)"/>
  <!-- Bold Sealing Tape -->
  <path d="M36 35 L74 51 L74 66 L64 70 L64 55 L26 39 Z" fill="var(--il-accent)"/>
  <!-- Crisp Shipping Label -->
  <path d="M28 56 L48 64 V78 L28 70 Z" fill="var(--il-paper)"/>
  <!-- Twine bow on top -->
  <path d="M46 34 C42 22 54 20 56 32 C60 20 72 22 66 34" stroke="var(--il-ink)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`,
};
