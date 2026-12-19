import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CourierListItem } from './features/couriers/types';
import { LiveMap, type LiveMapHandle, type MapFocus, type MapPadding } from './features/map/LiveMap';
import { createMapStore, type MapStore } from './features/map/mapStore';
import { planOrderTrip } from './features/map/orderTrip';
import type { LngLat } from './features/map/tripGeometry';
import { nextStopOf, planCourierTrip } from './features/map/tripPlanner';
import { useStreetRouter } from './features/map/useStreetRouter';
import { OrdersColumn } from './features/orders/OrdersColumn';
import { getOrderGroup } from './features/orders/grouping';
import type { ColumnLoadState, OrderItem, OrderPhotos } from './features/orders/types';
import type { SendOrderCommand } from './features/orders/commands';
import { OrderTray } from './features/tray/OrderTray';
import { DashboardShell } from './layout/DashboardShell';

interface DashboardAppProps {
  readonly mapStore?: MapStore;
  readonly orders?: readonly OrderItem[];
  readonly selectedOrderId?: string | null;
  readonly lateLimitMinutes?: number;
  readonly onSelectOrder?: (orderId: string | null) => void;
  readonly ordersState?: ColumnLoadState;
  readonly onRetryOrders?: () => void;
  readonly couriers?: readonly CourierListItem[];
  readonly courierNames?: ReadonlyMap<string, string>;
  readonly selectedCourierId?: string | null;
  readonly onSelectCourier?: (courierId: string) => void;
  readonly trayState?: ColumnLoadState;
  readonly traySubmitting?: boolean;
  readonly onRetryTray?: () => void;
  readonly trayProblem?: string | null;
  readonly photos?: OrderPhotos | null;
  readonly serverNow?: () => number;
  readonly onCommand: SendOrderCommand;
  /** Marks a problem reported on an order as dealt with. */
  readonly onResolveFlag?: (flagId: string) => Promise<void>;
  /** Something another person did that the admin should know about now. */
  readonly news?: string | null;
  readonly linkProblem?: string | null;
  /** False while another section is shown: the keyboard shortcuts then stay quiet. */
  readonly active?: boolean;
  readonly onLinkRetry?: () => void;
  readonly footer?: ReactNode;
  readonly onMapFrame?: (dtMs: number) => void;
  readonly onMapReady?: (handle: LiveMapHandle) => void;
}

/** The admin's own choice of a courier, valid for the order that was open at that moment. */
interface CourierChoice {
  readonly courierId: string;
  readonly orderId: string | null;
  readonly seq: number;
}

const EMPTY_ORDERS: readonly OrderItem[] = [];
const EMPTY_COURIERS: readonly CourierListItem[] = [];
const EMPTY_NAMES: ReadonlyMap<string, string> = new Map();

function positionOf(store: MapStore, courierId: string): LngLat | null {
  const c = store.sampleAll().find((s) => s.id === courierId);
  return c ? [c.lng, c.lat] : null;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * The dashboard's screen. It knows nothing of the server: state comes in as props and decisions
 * leave through onCommand. Positions live in the MapStore and never re-render it.
 */
export function App({
  mapStore,
  orders = EMPTY_ORDERS,
  selectedOrderId = null,
  lateLimitMinutes,
  onSelectOrder,
  ordersState = 'ready',
  onRetryOrders,
  couriers = EMPTY_COURIERS,
  courierNames = EMPTY_NAMES,
  selectedCourierId = null,
  onSelectCourier,
  trayState = 'ready',
  traySubmitting = false,
  onRetryTray,
  trayProblem = null,
  photos = null,
  serverNow,
  onCommand,
  onResolveFlag,
  news = null,
  linkProblem = null,
  active = true,
  onLinkRetry,
  footer,
  onMapFrame,
  onMapReady,
}: DashboardAppProps) {
  const defaultStore = useMemo(() => createMapStore(), []);
  const activeStore = mapStore ?? defaultStore;
  const [trayClearancePx, setTrayClearancePx] = useState(0);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) ?? null,
    [orders, selectedOrderId]
  );

  const selectedGroup = selectedOrder ? getOrderGroup(selectedOrder.status) : null;
  const isAssignMode =
    selectedGroup === 'needs_courier' && (selectedOrder?.allowedActions?.includes('offer') ?? false);

  const top3CourierIds = useMemo(() => {
    if (!isAssignMode || trayState === 'loading' || trayState === 'error' || trayState === 'empty') {
      return undefined;
    }
    const ids = couriers.slice(0, 3).map((c) => c.id);
    return ids.length > 0 ? ids : undefined;
  }, [isAssignMode, trayState, couriers]);

  const handleTrayHeightChange = useCallback((clearancePx: number) => {
    setTrayClearancePx((prev) => (Math.abs(prev - clearancePx) > 1 ? clearancePx : prev));
  }, []);

  const safePadding = useMemo<MapPadding>(
    () => ({
      top: 40,
      right: 16,
      bottom: selectedOrder ? trayClearancePx : 16,
      left: 16,
    }),
    [selectedOrder, trayClearancePx]
  );

  const router = useStreetRouter();
  useEffect(() => activeStore.setStreets(router), [activeStore, router]);
  const orderTrip = useMemo(() => {
    if (!selectedOrder) return null;
    const candidates = (isAssignMode ? couriers.slice(0, 3) : [])
      .map((c) => positionOf(activeStore, c.id))
      .filter((p) => p !== null);
    return planOrderTrip(selectedOrder, router, candidates);
  }, [selectedOrder, router, isAssignMode, couriers, activeStore]);

  // Wait for first measured tray height before triggering fitBounds so opening the tray does ONE camera move
  const effectiveFitPoints = trayClearancePx > 0 ? orderTrip?.fitPoints : undefined;

  // ---- the courier on the map -----------------------------------------------------------------
  const [choice, setChoice] = useState<CourierChoice | null>(null);
  /** Where a courier was when they left the planned streets; their trip is planned again from there. */
  const [replanFrom, setReplanFrom] = useState<{ courierId: string; at: LngLat } | null>(null);
  const explicitChoice = choice && choice.orderId === selectedOrderId ? choice : null;
  // An order on its way opens on its courier.
  const focusedId =
    explicitChoice?.courierId ?? (selectedGroup === 'in_transit' ? (selectedOrder?.courierId ?? null) : null);
  const focusSeq = explicitChoice?.seq ?? 0;

  const focusStop = useMemo(() => {
    if (!focusedId) return null;
    const carries = (o: OrderItem) => o.courierId === focusedId && getOrderGroup(o.status) === 'in_transit';
    const carried = selectedOrder && carries(selectedOrder) ? selectedOrder : orders.find(carries);
    if (carried) return nextStopOf(carried);
    if (isAssignMode && selectedOrder?.pickupLngLat) {
      return { lngLat: selectedOrder.pickupLngLat, label: selectedOrder.placeName };
    }
    return null;
  }, [focusedId, orders, isAssignMode, selectedOrder]);

  const focus = useMemo<MapFocus | null>(() => {
    if (!focusedId) return null;
    const from = replanFrom?.courierId === focusedId ? replanFrom.at : positionOf(activeStore, focusedId);
    const trip = router && focusStop && from ? planCourierTrip(router, from, focusStop) : null;
    return { courierId: focusedId, seq: focusSeq, trip };
  }, [focusedId, focusSeq, focusStop, router, activeStore, replanFrom]);

  const chooseCourier = useCallback(
    (courierId: string) => {
      setReplanFrom(null);
      setChoice((prev) => ({ courierId, orderId: selectedOrderId, seq: (prev?.seq ?? 0) + 1 }));
      if (isAssignMode && couriers.some((c) => c.id === courierId && c.eligible)) onSelectCourier?.(courierId);
    },
    [selectedOrderId, isAssignMode, couriers, onSelectCourier]
  );

  const leaveCourier = useCallback(() => {
    setChoice(null);
    if (selectedGroup === 'in_transit') onSelectOrder?.(null);
  }, [selectedGroup, onSelectOrder]);

  const handleTripStale = useCallback(() => {
    const at = focusedId ? positionOf(activeStore, focusedId) : null;
    if (focusedId && at) setReplanFrom({ courierId: focusedId, at });
  }, [focusedId, activeStore]);

  // Global keyboard shortcuts: 1/2/3 select courier, Enter sends, Escape closes tray.
  // Strictly ignored while typing in any input/textarea/select/contentEditable field.
  useEffect(() => {
    if (!active) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;

      if (e.key === 'Escape') {
        if (!explicitChoice && !selectedOrder) return;
        e.preventDefault();
        if (explicitChoice) leaveCourier();
        else onSelectOrder?.(null);
        return;
      }
      if (!selectedOrder) return;

      if (!isAssignMode || trayState === 'loading' || trayState === 'error' || trayState === 'empty') {
        return;
      }

      if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = Number(e.key) - 1;
        const target = couriers[idx];
        if (target) {
          e.preventDefault();
          chooseCourier(target.id);
        }
        return;
      }

      if (e.key === 'Enter') {
        if (trayState === 'offline' || traySubmitting) return;
        // A focused control answers Enter itself: a courier card only chooses, the send button sends.
        if (document.activeElement instanceof HTMLButtonElement) return;
        const chosen = couriers.find((c) => c.id === selectedCourierId);
        if (chosen && chosen.eligible) {
          e.preventDefault();
          void onCommand({ orderId: selectedOrder.id, action: 'offer', courierId: chosen.id });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    active,
    selectedOrder,
    isAssignMode,
    trayState,
    traySubmitting,
    couriers,
    selectedCourierId,
    explicitChoice,
    leaveCourier,
    chooseCourier,
    onSelectOrder,
    onCommand,
  ]);

  // An order on its way has one line only: the courier's.
  const showsOrderRoute = selectedGroup !== 'in_transit';

  const activeSelectedCourierId =
    isAssignMode &&
    trayState !== 'loading' &&
    trayState !== 'error' &&
    trayState !== 'empty' &&
    couriers.length > 0
      ? selectedCourierId
      : null;

  return (
    <DashboardShell
      ordersColumn={
        <OrdersColumn
          orders={orders}
          selectedOrderId={selectedOrderId}
          {...(lateLimitMinutes !== undefined ? { lateLimitMinutes } : {})}
          {...(onSelectOrder ? { onSelectOrder: (id) => onSelectOrder(id) } : {})}
          state={ordersState}
          {...(onRetryOrders ? { onRetry: onRetryOrders } : {})}
          footer={footer}
        />
      }
      map={
        <>
          <LiveMap
            store={activeStore}
            courierNames={courierNames}
            selectedCourierId={activeSelectedCourierId}
            {...(top3CourierIds ? { numberedCourierIds: top3CourierIds } : {})}
            onSelectCourier={chooseCourier}
            {...(effectiveFitPoints ? { fitPoints: effectiveFitPoints } : {})}
            safePadding={safePadding}
            {...(orderTrip ? { pins: orderTrip.pins } : {})}
            {...(orderTrip && showsOrderRoute
              ? { routeAhead: orderTrip.route, routeConnectors: orderTrip.connectors }
              : {})}
            focus={focus}
            showCard={!selectedOrder}
            paused={!active}
            onReturn={leaveCourier}
            onTripStale={handleTripStale}
            {...(onMapFrame ? { onFrame: onMapFrame } : {})}
            {...(onMapReady ? { onReady: onMapReady } : {})}
          />
          <div className="map-notes" role="status">
            {linkProblem ? (
              <p className="map-note" data-testid="link-note">
                {linkProblem}
                {onLinkRetry ? (
                  <button type="button" onClick={onLinkRetry}>
                    شغّلها هنا
                  </button>
                ) : null}
              </p>
            ) : null}
            {news ? (
              <p className="map-note map-note--news" data-testid="news-note">
                {news}
              </p>
            ) : null}
          </div>
          {selectedOrder ? (
            <OrderTray
              order={selectedOrder}
              state={trayState}
              submitting={traySubmitting}
              couriers={couriers}
              selectedCourierId={selectedCourierId}
              onSelectCourier={chooseCourier}
              problem={trayProblem}
              photos={photos}
              {...(serverNow ? { serverNow } : {})}
              onCommand={onCommand}
              {...(onResolveFlag ? { onResolveFlag } : {})}
              {...(onRetryTray ? { onRetry: onRetryTray } : {})}
              onHeightChange={handleTrayHeightChange}
            />
          ) : null}
        </>
      }
    />
  );
}
