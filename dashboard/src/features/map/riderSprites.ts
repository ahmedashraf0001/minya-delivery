// Rider sprite sheets built by map/scripts/build-sprites.mjs (see map/README.md).
// pickRiderFrame is pure; createRiderSprites loads the manifest and the sheets on demand.

export type RiderState = 'free' | 'busy' | 'lost';

export interface RiderManifest {
  /** Sheet pixels that correspond to the nominal size S. */
  readonly sourceSize: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly cols: number;
  readonly headings: number;
  readonly canonicalHeadings: number;
  readonly headingStepDeg: number;
  /** How high the camera stood when the rider was drawn; 90 would be straight from above. */
  readonly cameraElevationDeg: number;
  readonly leans: readonly number[];
  readonly anchor: readonly [number, number];
  readonly shadow: {
    readonly file: string;
    readonly width: number;
    readonly height: number;
    readonly sourceSize: number;
    readonly offset: readonly [number, number];
  };
  readonly sheets: Readonly<Record<RiderState, Readonly<Record<string, string>>>>;
}

export interface RiderFrame {
  readonly lean: number;
  readonly col: number;
  readonly row: number;
  /** Headings past 180 deg are the mirror image of the canonical frame. */
  readonly flip: boolean;
}

function nearestLean(leans: readonly number[], leanDeg: number): number {
  let best = leans[0]!;
  for (const l of leans) {
    if (Math.abs(l - leanDeg) < Math.abs(best - leanDeg)) best = l;
  }
  return best;
}

/**
 * The map is seen from straight above, the rider from a slope, which squeezes north-south. This is the pose whose
 * picture points along a street that runs at `headingDeg` on the map.
 */
export function poseForMapHeading(headingDeg: number, cameraElevationDeg: number): number {
  const rad = (headingDeg * Math.PI) / 180;
  const squeeze = Math.sin((cameraElevationDeg * Math.PI) / 180);
  return (Math.atan2(Math.sin(rad) * squeeze, Math.cos(rad)) * 180) / Math.PI;
}

export function pickRiderFrame(m: RiderManifest, headingDeg: number, leanDeg: number): RiderFrame {
  const pose = poseForMapHeading(headingDeg, m.cameraElevationDeg);
  const norm = ((pose % 360) + 360) % 360;
  const idx = Math.round(norm / m.headingStepDeg) % m.headings;
  const flip = idx >= m.canonicalHeadings;
  const canonical = flip ? m.headings - idx : idx;
  return {
    lean: nearestLean(m.leans, flip ? -leanDeg : leanDeg),
    col: canonical % m.cols,
    row: Math.floor(canonical / m.cols),
    flip,
  };
}

/** A sheet that failed to load is asked for again after this, the next time it is drawn. */
const RETRY_SHEET_MS = 5_000;

export interface RiderSprites {
  readonly manifest: RiderManifest;
  readonly shadow: HTMLImageElement;
  /** The sheet when loaded; otherwise starts loading it and returns null. */
  sheet(state: RiderState, lean: number): HTMLImageElement | null;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

export async function createRiderSprites(
  manifestUrl: string,
  onSheetReady: () => void
): Promise<RiderSprites> {
  const res = await fetch(manifestUrl);
  if (!res.ok) throw new Error(`Failed to load ${manifestUrl}: ${res.status}`);
  const manifest = (await res.json()) as RiderManifest;
  const shadow = await loadImage(new URL(manifest.shadow.file, manifestUrl).href);
  const loaded = new Map<string, HTMLImageElement>();
  const loading = new Set<string>();

  const request = (state: RiderState, lean: number): HTMLImageElement | null => {
    const key = `${state}:${lean}`;
    const hit = loaded.get(key);
    if (hit) return hit;
    if (!loading.has(key)) {
      loading.add(key);
      const rel = manifest.sheets[state][String(lean)];
      if (rel) {
        loadImage(new URL(rel, manifestUrl).href)
          .then((img) => {
            loaded.set(key, img);
            onSheetReady();
          })
          .catch((err: unknown) => {
            console.error('Rider sheet failed to load', err);
            setTimeout(() => loading.delete(key), RETRY_SHEET_MS);
          });
      }
    }
    return null;
  };

  for (const state of ['free', 'busy', 'lost'] as const) request(state, 0);

  return {
    manifest,
    shadow,
    sheet: request,
  };
}
