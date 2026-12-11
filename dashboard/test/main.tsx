import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/shared/tokens/fonts.css';
import '../src/shared/tokens/tokens.css';
import '../src/shared/tokens/base.css';
import { App } from '../src/App';
import { rankCouriers, type RankableCourier } from '../src/features/couriers/distance';
import type { CourierListItem } from '../src/features/couriers/types';
import type { CameraSnapshot, FollowSnapshot, LiveMapHandle, PlacedPinTag } from '../src/features/map/LiveMap';
import { createMapStore, type MapStore } from '../src/features/map/mapStore';
import { createStreetRouter, type StreetGraphData, type StreetRouter } from '../src/features/map/streetRouter';
import type { ColumnLoadState, OrderItem } from '../src/features/orders/types';
import type { OrderCommand } from '../src/features/orders/commands';
import {
  buildDeltaFrame,
  buildSnapFrame,
  generateCouriers,
  generateOrders,
  type GeneratedCourierSeed,
} from './generators';

declare global {
  interface Window {
    __DASH_TEST__?: {
      waitReady: () => Promise<void>;
      setState: (ordersState: ColumnLoadState, trayState: ColumnLoadState) => void;
      setSubmitting: (submitting: boolean) => void;
      selectOrder: (orderId: string | null) => void;
      selectCourier: (courierId: string) => void;
      getReactRenderCount: () => number;
      pushDeltaNow: () => void;
      placeCourierAt: (courierId: string, lngLat: readonly [number, number]) => void;
      startCouriers: (count: number) => void;
      stopCouriers: () => void;
      takeFrames: () => { frameMs: number[]; drawMs: number[] };
      loseSignal: (courierId: string) => void;
      getFollow: () => FollowSnapshot | null;
      getSelectedCourierId: () => string | null;
      getSelectedOrderId: () => string | null;
      getLastAction: () => OrderCommand | null;
      getCourierClientPos: (courierId: string) => { x: number; y: number } | null;
      getPinClientPos: (kind: 'shop' | 'customer') => { x: number; y: number; lngLat: [number, number] } | null;
      getPinTagRects: () => readonly PlacedPinTag[];
      getFitPointsClient: () => Array<{ x: number; y: number }>;
      getCamera: () => CameraSnapshot | null;
    };
  }
}

interface Streets {
  readonly data: StreetGraphData;
  readonly router: StreetRouter;
}

interface BenchState {
  frameTimes: number[];
  timerId: number | null;
  elapsedSec: number;
  baseNowMs: number;
  seeds: GeneratedCourierSeed[];
}

const BASE_NOW_MS = 1_765_410_000_000;
const LATE_LIMIT_MINUTES = 10;

function DashboardTestHarness() {
  const renderCountRef = useRef(0);
  const [mapStore] = useState<MapStore>(() => createMapStore());

  const [graph, setGraph] = useState<Streets | null>(null);
  const [seeds, setSeeds] = useState<GeneratedCourierSeed[]>([]);
  const [ordersState, setOrdersState] = useState<ColumnLoadState>('ready');
  const [trayState, setTrayState] = useState<ColumnLoadState>('ready');
  const [traySubmitting, setTraySubmitting] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>('ord-1');
  const [selectedCourierId, setSelectedCourierId] = useState<string | null>('c-1');
  const [snapshotNowMs, setSnapshotNowMs] = useState(0);

  const mapReadyRef = useRef(false);
  const mapHandleRef = useRef<LiveMapHandle | null>(null);
  const readyResolversRef = useRef<Array<() => void>>([]);
  const lastActionRef = useRef<OrderCommand | null>(null);
  const benchRef = useRef<BenchState>({
    frameTimes: [],
    timerId: null,
    elapsedSec: 0,
    baseNowMs: BASE_NOW_MS,
    seeds: [],
  });
  const selectedOrderRef = useRef(selectedOrderId);
  const selectedCourierRef = useRef(selectedCourierId);

  useEffect(() => {
    renderCountRef.current += 1;
    selectedOrderRef.current = selectedOrderId;
    selectedCourierRef.current = selectedCourierId;
  });

  const orders: readonly OrderItem[] = useMemo(() => generateOrders(), []);

  const checkReady = useCallback(() => {
    if (mapReadyRef.current && graph !== null) {
      const list = readyResolversRef.current.splice(0);
      for (const resolve of list) resolve();
    }
  }, [graph]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch('/map/data/street-graph.json');
      const data = (await res.json()) as StreetGraphData;
      if (cancelled) return;
      const built: Streets = { data, router: createStreetRouter(data) };
      const initialSeeds = generateCouriers(data, built.router, 12);
      const baseNow = benchRef.current.baseNowMs;
      benchRef.current.seeds = initialSeeds;
      const nowMs = performance.now();
      mapStore.applyFrame(buildSnapFrame(initialSeeds, baseNow, 0), nowMs);
      setSnapshotNowMs(nowMs);
      setGraph(built);
      setSeeds(initialSeeds);
    })();
    return () => {
      cancelled = true;
    };
  }, [mapStore]);

  useEffect(() => {
    checkReady();
  }, [checkReady]);

  const courierNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of seeds) m.set(s.id, s.name);
    return m;
  }, [seeds]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) ?? null,
    [orders, selectedOrderId]
  );

  // Rank couriers from live store snapshot when order or courier set changes (never re-rendered by delta frames)
  const courierList: readonly CourierListItem[] = useMemo(() => {
    if (!selectedOrder || !selectedOrder.pickupLngLat || seeds.length === 0) return [];
    const liveById = new Map(mapStore.sampleAll(snapshotNowMs).map((c) => [c.id, c]));
    const rankable: Array<RankableCourier & { name: string; lastSeenTs: number }> = seeds.map((s) => {
      const live = liveById.get(s.id);
      const fallback = s.path[0] ?? [31.34654, 30.51193];
      return {
        id: s.id,
        name: s.name,
        status: live?.status ?? s.status,
        online: live?.online ?? s.online,
        position: live ? [live.lng, live.lat] : fallback,
        ...(s.cashFloatPiastres !== undefined ? { cashFloatPiastres: s.cashFloatPiastres } : {}),
        lastSeenTs: live?.lastSeenTs ?? (s.online ? BASE_NOW_MS : BASE_NOW_MS - s.lastSeenOffsetMs),
      };
    });

    return rankCouriers(rankable, selectedOrder.pickupLngLat, selectedOrder.budgetPiastres).map((r) => ({
      id: r.courier.id,
      name: r.courier.name,
      status: r.courier.status,
      online: r.courier.online,
      distanceM: r.distanceM,
      ...(r.courier.cashFloatPiastres !== undefined
        ? { cashFloatPiastres: r.courier.cashFloatPiastres }
        : {}),
      floatInsufficient: r.tier === 1,
      lastSeenTs: r.courier.lastSeenTs,
      eligible: r.eligible,
    }));
  }, [seeds, selectedOrder, mapStore, snapshotNowMs]);

  const handleMapFrame = useCallback((dtMs: number) => {
    if (dtMs < 250) {
      benchRef.current.frameTimes.push(dtMs);
    }
  }, []);

  const handleMapReady = useCallback(
    (handle: LiveMapHandle) => {
      mapHandleRef.current = handle;
      mapReadyRef.current = true;
      checkReady();
    },
    [checkReady]
  );

  const handleSelectOrder = useCallback(
    (orderId: string | null) => {
      const nowMs = performance.now();
      setSelectedOrderId(orderId);
      setSnapshotNowMs(nowMs);
      if (orderId && seeds.length > 0) {
        const nextOrder = orders.find((o) => o.id === orderId);
        if (nextOrder?.pickupLngLat) {
          const liveById = new Map(mapStore.sampleAll(nowMs).map((c) => [c.id, c]));
          const rankable: RankableCourier[] = seeds.map((s) => {
            const live = liveById.get(s.id);
            const pt = s.path[0] ?? [31.34654, 30.51193];
            return {
              id: s.id,
              status: live?.status ?? s.status,
              online: live?.online ?? s.online,
              position: live ? [live.lng, live.lat] : pt,
              ...(s.cashFloatPiastres !== undefined ? { cashFloatPiastres: s.cashFloatPiastres } : {}),
            };
          });
          const firstEligible = rankCouriers(
            rankable,
            nextOrder.pickupLngLat,
            nextOrder.budgetPiastres
          ).find((r) => r.eligible);
          if (firstEligible) setSelectedCourierId(firstEligible.courier.id);
        }
      }
    },
    [orders, seeds, mapStore]
  );

  const handleCommand = useCallback(async (command: OrderCommand) => {
    lastActionRef.current = command;
    return true;
  }, []);

  useEffect(() => {
    window.__DASH_TEST__ = {
      waitReady: () =>
        new Promise<void>((resolve) => {
          if (mapReadyRef.current && graph !== null) {
            resolve();
            return;
          }
          readyResolversRef.current.push(resolve);
        }),
      setState: (nextOrders, nextTray) => {
        setOrdersState(nextOrders);
        setTrayState(nextTray);
      },
      setSubmitting: (sub) => {
        setTraySubmitting(sub);
      },
      selectOrder: (orderId) => {
        handleSelectOrder(orderId);
      },
      selectCourier: (courierId) => {
        setSelectedCourierId(courierId);
        },
      getReactRenderCount: () => renderCountRef.current,
      pushDeltaNow: () => {
        const b = benchRef.current;
        b.elapsedSec += 2;
        const nextNow = b.baseNowMs + Math.round(b.elapsedSec * 1000);
        mapStore.applyFrame(buildDeltaFrame(b.seeds, nextNow, b.elapsedSec), performance.now());
      },
      placeCourierAt: (courierId, lngLat) => {
        const b = benchRef.current;
        b.elapsedSec += 2;
        const nextNow = b.baseNowMs + Math.round(b.elapsedSec * 1000);
        const existing = mapStore.sampleAll(performance.now()).find((c) => c.id === courierId);
        const st = existing?.status ?? 'free';
        // Apply immediately by stepping past MAX_INTERPOLATION_GAP_MS or 2 frames so position lands exact
        mapStore.applyFrame(
          {
            t: 'delta',
            now: nextNow + 120_000,
            c: [
              [
                courierId,
                st,
                nextNow + 120_000,
                Math.round(lngLat[1] * 1e6),
                Math.round(lngLat[0] * 1e6),
                0,
                0,
                5,
                1,
              ],
            ],
            gone: [],
          },
          performance.now()
        );
        b.baseNowMs = nextNow + 120_000;
        b.elapsedSec = 0;
      },
      startCouriers: (count) => {
        if (!graph) return;
        const b = benchRef.current;
        if (b.timerId !== null) window.clearInterval(b.timerId);
        const list = count === b.seeds.length ? b.seeds : generateCouriers(graph.data, graph.router, count);
        if (list !== b.seeds) {
          b.seeds = list;
          setSeeds(list);
          mapStore.applyFrame(buildSnapFrame(list, b.baseNowMs, 0), performance.now());
        }
        const step = () => {
          b.elapsedSec += 1.5;
          mapStore.applyFrame(
            buildDeltaFrame(b.seeds, b.baseNowMs + Math.round(b.elapsedSec * 1000), b.elapsedSec),
            performance.now()
          );
        };
        step();
        b.timerId = window.setInterval(step, 1500);
      },
      stopCouriers: () => {
        const b = benchRef.current;
        if (b.timerId !== null) window.clearInterval(b.timerId);
        b.timerId = null;
      },
      takeFrames: () => ({
        frameMs: benchRef.current.frameTimes.splice(0),
        drawMs: [...(mapHandleRef.current?.takeDrawTimes() ?? [])],
      }),
      loseSignal: (courierId) => {
        const b = benchRef.current;
        b.seeds = b.seeds.map((s) => (s.id === courierId ? { ...s, online: false } : s));
        const c = mapStore.sampleAll(performance.now()).find((s) => s.id === courierId);
        if (!c) return;
        b.elapsedSec += 1;
        const now = b.baseNowMs + Math.round(b.elapsedSec * 1000);
        mapStore.applyFrame(
          {
            t: 'delta',
            now,
            c: [[courierId, c.status, now, Math.round(c.lat * 1e6), Math.round(c.lng * 1e6), Math.round(c.bearing), 0, 8, 0]],
            gone: [],
          },
          performance.now()
        );
      },
      getFollow: () => mapHandleRef.current?.getFollow() ?? null,
      getSelectedCourierId: () => selectedCourierRef.current,
      getSelectedOrderId: () => selectedOrderRef.current,
      getLastAction: () => lastActionRef.current,
      getCourierClientPos: (courierId) => {
        const handle = mapHandleRef.current;
        const sampled = mapStore.sampleAll(performance.now()).find((c) => c.id === courierId);
        const mapEl = document.querySelector('[data-testid="live-map"]');
        if (!handle || !sampled || !mapEl) return null;
        const rect = mapEl.getBoundingClientRect();
        const pt = handle.project([sampled.lng, sampled.lat]);
        return { x: rect.left + pt.x, y: rect.top + pt.y };
      },
      getPinClientPos: (kind) => {
        const handle = mapHandleRef.current;
        const pin = handle?.getPins().find((p) => p.kind === kind);
        const mapEl = document.querySelector('[data-testid="live-map"]');
        if (!handle || !pin || !mapEl) return null;
        const rect = mapEl.getBoundingClientRect();
        const pt = handle.project(pin.lngLat);
        return {
          x: rect.left + pt.x,
          y: rect.top + pt.y,
          lngLat: [pin.lngLat[0], pin.lngLat[1]],
        };
      },
      getPinTagRects: () => mapHandleRef.current?.getPinTagRects() ?? [],
      getFitPointsClient: () => {
        const handle = mapHandleRef.current;
        const mapEl = document.querySelector('[data-testid="live-map"]');
        if (!handle || !mapEl) return [];
        const rect = mapEl.getBoundingClientRect();
        return handle.getFitPoints().map((ll) => {
          const p = handle.project(ll);
          return { x: rect.left + p.x, y: rect.top + p.y };
        });
      },
      getCamera: () => mapHandleRef.current?.getCamera() ?? null,
    };
  }, [graph, mapStore, handleSelectOrder]);

  return (
    <App
      mapStore={mapStore}
      orders={ordersState === 'empty' ? [] : orders}
      selectedOrderId={selectedOrderId}
      lateLimitMinutes={LATE_LIMIT_MINUTES}
      onSelectOrder={handleSelectOrder}
      ordersState={ordersState}
      onRetryOrders={() => setOrdersState('ready')}
      couriers={trayState === 'empty' ? [] : courierList}
      courierNames={courierNames}
      selectedCourierId={selectedCourierId}
      onSelectCourier={(id) => {
        setSelectedCourierId(id);
        }}
      trayState={trayState}
      traySubmitting={traySubmitting}
      onRetryTray={() => setTrayState('ready')}
      onCommand={handleCommand}
      onMapFrame={handleMapFrame}
      onMapReady={handleMapReady}
    />
  );
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Root element #root not found');

createRoot(rootEl).render(
  <StrictMode>
    <DashboardTestHarness />
  </StrictMode>
);
