// Palette v3 — Single source of truth for all colours across UI, MapLibre map, and 3D rider.
// Strictly derived from design/v3/PALETTE.md. No colour literals outside this file.

export const BASE_PALETTES = {
  nile: {
    id: 'nile',
    index: 1,
    nameAr: 'شمس ونيل',
    nameEn: 'Sun & Nile',
    brand: '#FFC21A',
    deep: '#06343B',
    support: '#0E7C7B',
    pop: '#FF6B4A',
    ground: '#F0F6F4',
    surface: '#FFFFFF',
    tint: '#DCECE9',
    error: '#C9302C',
  },
  orange: {
    id: 'orange',
    index: 2,
    nameAr: 'برتقان',
    nameEn: 'Orange',
    brand: '#FF6A1F',
    deep: '#111C3D',
    support: '#2F62E0',
    pop: '#FFD166',
    ground: '#F3F6FC',
    surface: '#FFFFFF',
    tint: '#E1E9FA',
    error: '#B3261E',
  },
  field: {
    id: 'field',
    index: 3,
    nameAr: 'غيط',
    nameEn: 'Field',
    brand: '#1FB56B',
    deep: '#0A2E23',
    support: '#E9EE5A',
    pop: '#FF7A45',
    ground: '#F2F8F1',
    surface: '#FFFFFF',
    tint: '#DDF0DF',
    error: '#C9302C',
  },
};

export const PALETTE_ORDER = ['nile', 'orange', 'field'];

// Neutral material constants for physically plausible 3D parts (rubber, steel, chrome, warm bulb)
const MAT_NEUTRALS = {
  black: '#0A0D10',
  white: '#FFFFFF',
  warmWhite: '#FFF8E2',
  headlightGlow: '#FFF4C4',
  chrome: '#E2E7EC',
  alloy: '#B8C1C9',
  gunmetal: '#3A424A',
  rubber: '#1C2026',
  seatLeather: '#20242A',
  canalDayBase: '#3AA6A0',
  canalDayEdge: '#7BD0C7',
  canalNightBase: '#124652',
  canalNightEdge: '#276B78',
  countrysideGreen: '#D7E7D5',
  parkDayBase: '#BEE0BE',
  parkNightBase: '#15382C',
  warmSand: '#FAF7F0',
  mutedGrey: '#8B959E',
};

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    ((1 << 24) | (clamp(r) << 16) | (clamp(g) << 8) | clamp(b))
      .toString(16)
      .slice(1)
      .toUpperCase()
  );
}

export function mixHex(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

export function hexAlpha(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha).toFixed(3)})`;
}

export function resolveTheme(paletteId, mode = 'day') {
  const p = BASE_PALETTES[paletteId] || BASE_PALETTES.nile;
  const isNight = mode === 'night';

  // Night rules from PALETTE.md:
  // "ground is deep darkened, surfaces rise in two steps toward support, text is ground, brand stays."
  const nightGround = mixHex(p.deep, MAT_NEUTRALS.black, 0.45);
  const nightSurface1 = mixHex(p.deep, p.support, 0.14);
  const nightSurface2 = mixHex(p.deep, p.support, 0.28);
  const nightBorder = mixHex(p.deep, p.ground, 0.22);

  // Day UI tokens
  const dayBorder = mixHex(p.tint, p.deep, 0.14);
  const dayTextMuted = mixHex(p.deep, p.ground, 0.32);
  const nightTextMuted = mixHex(p.ground, p.deep, 0.34);

  // Map colours strictly following PALETTE.md "Map, day" and night hue rules
  const mapDay = {
    // Outside town: soft green toward tint
    outside: mixHex(MAT_NEUTRALS.countrysideGreen, p.tint, 0.45),
    // Town footprint: ground a step warmer and lighter than outside
    townFootprint: mixHex(p.ground, MAT_NEUTRALS.warmSand, 0.36),
    townEdge: mixHex(p.tint, p.deep, 0.12),
    park: mixHex(MAT_NEUTRALS.parkDayBase, p.tint, 0.28),
    parkStroke: mixHex(MAT_NEUTRALS.parkDayBase, p.deep, 0.22),
    building: mixHex(p.tint, p.ground, 0.35),
    buildingStroke: mixHex(p.tint, p.deep, 0.18),
    buildingExtrude: mixHex(p.tint, p.ground, 0.22),
    // Sky band & soft horizon haze (follow mode depth)
    skyTop: mixHex(p.tint, p.support, paletteId === 'field' ? 0.14 : 0.24),
    horizon: mixHex(p.ground, p.surface, 0.68),
    fog: mixHex(p.ground, p.tint, 0.35),
    // Canal: clear blue-green, never grey, with a lighter edge
    canal: mixHex(MAT_NEUTRALS.canalDayBase, p.support, paletteId === 'field' ? 0.08 : 0.18),
    canalEdge: mixHex(MAT_NEUTRALS.canalDayEdge, p.surface, 0.26),
    canalShimmer: hexAlpha(p.surface, 0.38),
    // Railway: thin dark line with ties, quiet
    railLine: mixHex(p.deep, p.ground, 0.44),
    railTies: mixHex(p.deep, p.ground, 0.46),
    // Roads: white, three clear widths; main roads carry a pale tint of brand and a soft casing
    laneFill: mixHex(p.surface, p.ground, 0.22),
    laneCasing: mixHex(p.tint, p.deep, 0.14),
    streetFill: p.surface,
    streetCasing: mixHex(p.tint, p.deep, 0.20),
    mainFill: mixHex(p.surface, p.brand, 0.18),
    mainCasing: mixHex(mixHex(p.surface, p.brand, 0.40), MAT_NEUTRALS.mutedGrey, 0.26),
    bridgeCasing: mixHex(p.tint, p.deep, 0.24),
    // Labels: deep at about 70%, halo in ground colour
    labelText: hexAlpha(p.deep, 0.78),
    labelMajor: hexAlpha(p.deep, 0.88),
    labelHalo: mixHex(p.ground, p.surface, 0.35),
    // Route ahead / done: brand with deep casing / deep at 25%
    routeAhead: p.brand,
    routeCasing: p.deep,
    routePulse: mixHex(p.brand, p.surface, 0.65),
    routeDone: hexAlpha(p.deep, 0.25),
    // Pins & POIs
    poiBg: p.surface,
    poiStroke: mixHex(p.deep, p.support, 0.35),
    poiGlyph: p.deep,
    purchaseFill: p.support,
    purchaseStroke: p.surface,
    customerFill: p.brand,
    customerStroke: p.deep,
    signalLostRing: hexAlpha(p.deep, 0.6),
    headlightCone: hexAlpha(MAT_NEUTRALS.headlightGlow, 0.0),
    attrBg: hexAlpha(p.ground, 0.88),
    attrText: hexAlpha(p.deep, 0.82),
  };

  const mapNight = {
    outside: mixHex(nightGround, MAT_NEUTRALS.parkNightBase, 0.22),
    townFootprint: mixHex(nightGround, nightSurface1, 0.62),
    townEdge: hexAlpha(p.support, 0.2),
    park: mixHex(MAT_NEUTRALS.parkNightBase, nightGround, 0.35),
    parkStroke: hexAlpha(p.support, 0.22),
    building: mixHex(nightSurface1, nightSurface2, 0.45),
    buildingStroke: hexAlpha(p.ground, 0.1),
    buildingExtrude: mixHex(nightSurface1, nightSurface2, 0.6),
    skyTop: mixHex(nightGround, MAT_NEUTRALS.black, 0.55),
    horizon: mixHex(nightSurface1, p.support, 0.22),
    fog: mixHex(nightGround, nightSurface1, 0.55),
    canal: mixHex(MAT_NEUTRALS.canalNightBase, p.deep, 0.22),
    canalEdge: mixHex(MAT_NEUTRALS.canalNightEdge, p.support, paletteId === 'field' ? 0.1 : 0.24),
    canalShimmer: hexAlpha(p.ground, 0.18),
    railLine: hexAlpha(p.ground, 0.36),
    railTies: hexAlpha(p.ground, 0.36),
    laneFill: mixHex(nightSurface1, p.ground, 0.1),
    laneCasing: mixHex(nightGround, MAT_NEUTRALS.black, 0.32),
    streetFill: mixHex(nightSurface2, p.ground, 0.16),
    streetCasing: mixHex(nightGround, MAT_NEUTRALS.black, 0.36),
    mainFill: mixHex(nightSurface2, p.brand, 0.12),
    mainCasing: mixHex(mixHex(nightSurface2, p.brand, 0.12), nightGround, 0.54),
    bridgeCasing: mixHex(nightSurface1, nightGround, 0.38),
    labelText: hexAlpha(p.ground, 0.78),
    labelMajor: hexAlpha(p.ground, 0.92),
    labelHalo: nightGround,
    routeAhead: p.brand,
    routeCasing: mixHex(p.deep, MAT_NEUTRALS.black, 0.5),
    routePulse: mixHex(p.brand, p.surface, 0.72),
    routeDone: hexAlpha(p.ground, 0.24),
    poiBg: nightSurface2,
    poiStroke: hexAlpha(p.ground, 0.36),
    poiGlyph: p.ground,
    purchaseFill: p.support,
    purchaseStroke: nightGround,
    customerFill: p.brand,
    customerStroke: p.surface,
    signalLostRing: hexAlpha(p.ground, 0.72),
    headlightCone: MAT_NEUTRALS.headlightGlow,
    attrBg: hexAlpha(nightGround, 0.86),
    attrText: hexAlpha(p.ground, 0.8),
  };

  // 3D Rider material palette roles (box: brand, jacket: support, frame/helmet: deep & white, tail: error)
  const rider = {
    box: p.brand,
    boxLid: p.brand,
    boxLatch: MAT_NEUTRALS.gunmetal,
    boxReflector: p.surface,
    boxReflectorRear: p.error,
    jacket: p.support,
    jacketTrim: mixHex(p.support, p.deep, 0.45),
    trousers: mixHex(p.deep, MAT_NEUTRALS.gunmetal, 0.42),
    gloves: mixHex(p.deep, MAT_NEUTRALS.black, 0.35),
    shoes: mixHex(p.deep, MAT_NEUTRALS.black, 0.45),
    helmetShell: p.surface,
    helmetStripe: p.deep,
    helmetVisor: mixHex(p.deep, MAT_NEUTRALS.black, 0.55),
    frame: p.deep,
    tank: p.deep,
    tankAccent: p.brand,
    fender: p.deep,
    seat: MAT_NEUTRALS.seatLeather,
    tire: MAT_NEUTRALS.rubber,
    rim: MAT_NEUTRALS.alloy,
    chrome: MAT_NEUTRALS.chrome,
    engineBlock: MAT_NEUTRALS.gunmetal,
    engineFins: MAT_NEUTRALS.alloy,
    exhaust: MAT_NEUTRALS.chrome,
    tailLight: p.error,
    headlightLens: MAT_NEUTRALS.headlightGlow,
    headlightHousing: p.deep,
    turnSignal: p.pop,
    rack: MAT_NEUTRALS.gunmetal,
    skin: mixHex(p.ground, p.pop, 0.42),
    signalLostTone: MAT_NEUTRALS.mutedGrey,
    signalLostDark: MAT_NEUTRALS.gunmetal,
    signalLostLight: p.ground,
  };

  return {
    id: p.id,
    index: p.index,
    nameAr: p.nameAr,
    nameEn: p.nameEn,
    mode,
    isNight,
    tokens: p,
    ui: isNight
      ? {
          ground: nightGround,
          surface: nightSurface1,
          surface2: nightSurface2,
          tint: nightSurface2,
          border: nightBorder,
          text: p.ground,
          textMuted: nightTextMuted,
          brand: p.brand,
          onBrand: p.deep,
          primaryBg: p.ground,
          primaryText: p.deep,
          support: p.support,
          pop: p.pop,
          error: p.error,
        }
      : {
          ground: p.ground,
          surface: p.surface,
          surface2: p.tint,
          tint: p.tint,
          border: dayBorder,
          text: p.deep,
          textMuted: dayTextMuted,
          brand: p.brand,
          onBrand: p.deep,
          primaryBg: p.deep,
          primaryText: p.surface,
          support: p.support,
          pop: p.pop,
          error: p.error,
        },
    map: isNight ? mapNight : mapDay,
    rider,
    neutrals: MAT_NEUTRALS,
  };
}
