import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { App } from '../../App';
import { ApiError } from '../../shared/api/apiClient';
import { courierChoices } from '../couriers/choices';
import { createMapStore, type MapStore } from '../map/mapStore';
import type { OrderCommand } from '../orders/commands';
import { getOrderGroup } from '../orders/grouping';
import type { ColumnLoadState, OrderItem } from '../orders/types';
import { createChime, readMuted, saveMuted } from './alerts';
import { createCommandSender } from './commandSender';
import type { LinkStatus, OrderEvent } from './realtimeClient';
import type { QueueOrder, ServerApi } from './serverApi';
import { commandProblemText, eventText, ORDER_GONE } from './texts';
import { useRealtime } from './useRealtime';

const QUEUE = ['queue'];
const COURIERS = ['couriers'];
/** With the live link up this only repairs a missed event; without it, it is the only news. */
const REFETCH_LINK_UP_MS = 60_000;
const REFETCH_LINK_DOWN_MS = 20_000;
const CLOCK_MS = 15_000;
const NEWS_MS = 8_000;
const LATE_AFTER_MIN = 10;
/** Events often come in groups; one reading of the list answers them all. */
const EVENT_GATHER_MS = 300;

const LINK_TEXT: Partial<Record<LinkStatus, string>> = {
  down: 'الخريطة الحية واقفة، وبنحاول نرجّعها. الطلبات لسه شغالة وبتتحدث كل 20 ثانية.',
  replaced: 'الداشبورد اتفتحت في مكان تاني، فالخريطة وقفت هنا.',
};

/** Changes only when someone appears, leaves, or changes state; never for a movement. */
function fleetSignature(store: MapStore): string {
  return store
    .sampleAll()
    .map((c) => `${c.id}:${c.status}:${c.online ? 1 : 0}`)
    .sort()
    .join('|');
}

function loadState(query: { isPending: boolean; error: Error | null; data: unknown }): ColumnLoadState {
  const unreachable = query.error instanceof ApiError && query.error.kind !== 'server';
  if (query.data !== undefined) return unreachable ? 'offline' : 'ready';
  if (query.isPending) return 'loading';
  return unreachable ? 'offline' : 'error';
}

interface LiveDashboardProps {
  readonly api: ServerApi;
  readonly apiUrl: string;
  readonly onSignOut: () => void;
  /** False while another section is shown. */
  readonly active?: boolean;
  /** Orders waiting for the office, for the red number on the nav rail. */
  readonly onWaitingChange?: (waiting: number) => void;
}

export function LiveDashboard({ api, apiUrl, onSignOut, active = true, onWaitingChange }: LiveDashboardProps) {
  const queryClient = useQueryClient();
  const [mapStore] = useState(createMapStore);
  const [sendOnce] = useState(() => createCommandSender(api.sendCommand));
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ orderId: string; courierId: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<{ orderId: string; text: string } | null>(null);
  const [news, setNews] = useState<string | null>(null);
  const [muted, setMuted] = useState(readMuted);
  const [nowMs, setNowMs] = useState(Date.now);

  const refetchAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: QUEUE });
    void queryClient.invalidateQueries({ queryKey: COURIERS });
  }, [queryClient]);

  const gatherRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const handleOrderEvent = useCallback(
    (event: OrderEvent) => {
      const known = queryClient.getQueryData<QueueOrder[]>(QUEUE)?.find((o) => o.id === event.orderId);
      if (known && known.version >= event.version) return;
      const text = known ? eventText(event.kind, known) : null;
      if (text) setNews(text);
      clearTimeout(gatherRef.current);
      gatherRef.current = setTimeout(refetchAll, EVENT_GATHER_MS);
    },
    [queryClient, refetchAll]
  );
  useEffect(() => () => clearTimeout(gatherRef.current), []);

  const link = useRealtime({ api, apiUrl, mapStore, onOrderEvent: handleOrderEvent, onConnected: refetchAll });
  const refetchInterval = link.status === 'up' ? REFETCH_LINK_UP_MS : REFETCH_LINK_DOWN_MS;

  const queue = useQuery({ queryKey: QUEUE, queryFn: ({ signal }) => api.getQueue(signal), refetchInterval });
  const fleet = useQuery({ queryKey: COURIERS, queryFn: ({ signal }) => api.getCouriers(signal), refetchInterval });
  const queueOrders = queue.data;
  const couriersOnDuty = fleet.data;

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!news) return;
    const timer = setTimeout(() => setNews(null), NEWS_MS);
    return () => clearTimeout(timer);
  }, [news]);

  const orders = useMemo<readonly OrderItem[]>(
    () =>
      (queueOrders ?? []).map((o) => ({
        ...o,
        waitingMinutes: Math.max(0, Math.floor((nowMs - o.createdAtMs) / 60_000)),
      })),
    [queueOrders, nowMs]
  );
  const selectedOrder = queueOrders?.find((o) => o.id === selectedOrderId) ?? null;

  // ---- new orders: sound and the number in the browser tab ----------------------------------------
  const chimeRef = useRef<ReturnType<typeof createChime> | null>(null);
  useEffect(() => {
    const chime = createChime();
    chimeRef.current = chime;
    return () => chime.close();
  }, []);
  const heardRef = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!queueOrders) return;
    const heard = heardRef.current;
    if (heard && !muted && queueOrders.some((o) => o.status === 'submitted' && !heard.has(o.id))) {
      chimeRef.current?.play();
    }
    heardRef.current = new Set(queueOrders.map((o) => o.id));
  }, [queueOrders, muted]);

  const waiting = orders.filter((o) => getOrderGroup(o.status) !== 'in_transit').length;
  useEffect(() => {
    onWaitingChange?.(waiting);
  }, [waiting, onWaitingChange]);
  useEffect(() => {
    document.title = waiting > 0 ? `(${waiting}) مشوار` : 'مشوار';
    return () => {
      document.title = 'مشوار';
    };
  }, [waiting]);

  // ---- couriers for the open order ------------------------------------------------------------------
  const signature = useSyncExternalStore(mapStore.subscribe, () => fleetSignature(mapStore));
  const target = selectedOrder ? (selectedOrder.pickupLngLat ?? selectedOrder.customerLngLat) : undefined;
  const mapLive = link.status === 'up';
  const couriers = useMemo(
    () => (couriersOnDuty && target ? courierChoices(couriersOnDuty, mapStore.sampleAll(), target, mapLive) : []),
    // The positions are read when the order, the fleet or someone's state changes, not on every
    // movement: the list must not reorder under the admin's hand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [couriersOnDuty, target?.[0], target?.[1], mapLive, signature, selectedOrderId, mapStore]
  );
  const courierNames = useMemo(() => new Map((couriersOnDuty ?? []).map((c) => [c.id, c.name])), [couriersOnDuty]);
  const pickedId = picked && picked.orderId === selectedOrderId ? picked.courierId : null;
  const selectedCourierId =
    couriers.find((c) => c.id === pickedId && c.eligible)?.id ?? couriers.find((c) => c.eligible)?.id ?? null;

  const photos = useQuery({
    queryKey: ['photos', selectedOrderId],
    queryFn: ({ signal }) => api.getOrderPhotos(selectedOrderId!, signal),
    enabled: selectedOrder !== null && getOrderGroup(selectedOrder.status) === 'needs_review',
    staleTime: 60_000,
  });

  const handleCommand = async (command: OrderCommand): Promise<boolean> => {
    const order = queueOrders?.find((o) => o.id === command.orderId);
    if (sending) return false;
    if (!order) {
      setProblem({ orderId: command.orderId, text: ORDER_GONE });
      return false;
    }
    setSending(true);
    setProblem(null);
    try {
      await sendOnce(command, order.version);
      // The screen changes only with what the server now says.
      await queryClient.invalidateQueries({ queryKey: QUEUE });
      void queryClient.invalidateQueries({ queryKey: COURIERS });
      return true;
    } catch (err) {
      setProblem({ orderId: command.orderId, text: commandProblemText(err) });
      refetchAll();
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleResolveFlag = async (flagId: string): Promise<void> => {
    await api.resolveFlag(flagId);
    await queryClient.invalidateQueries({ queryKey: QUEUE });
  };

  const ordersState = loadState(queue);
  // Only choosing a courier needs the couriers; a review goes on without them.
  const trayState =
    selectedOrder && getOrderGroup(selectedOrder.status) === 'needs_courier'
      ? loadState(fleet)
      : ordersState === 'offline'
        ? 'offline'
        : 'ready';

  return (
    <App
      mapStore={mapStore}
      orders={orders}
      ordersState={ordersState}
      onRetryOrders={refetchAll}
      lateLimitMinutes={LATE_AFTER_MIN}
      selectedOrderId={selectedOrder ? selectedOrderId : null}
      onSelectOrder={(id) => {
        setSelectedOrderId(id);
        setProblem(null);
      }}
      couriers={couriers}
      courierNames={courierNames}
      selectedCourierId={selectedCourierId}
      onSelectCourier={(courierId) => {
        if (selectedOrderId) setPicked({ orderId: selectedOrderId, courierId });
      }}
      trayState={trayState}
      traySubmitting={sending}
      trayProblem={problem && problem.orderId === selectedOrderId ? problem.text : null}
      photos={photos.data ?? null}
      serverNow={link.serverNow}
      onRetryTray={refetchAll}
      onCommand={handleCommand}
      onResolveFlag={handleResolveFlag}
      news={news}
      active={active}
      linkProblem={LINK_TEXT[link.status] ?? null}
      {...(link.status === 'replaced' ? { onLinkRetry: link.takeOver } : {})}
      footer={
        <>
          <button
            type="button"
            aria-pressed={!muted}
            onClick={() => {
              saveMuted(!muted);
              setMuted(!muted);
            }}
            data-testid="mute-toggle"
          >
            {muted ? 'الصوت مقفول' : 'الصوت شغال'}
          </button>
          <button type="button" onClick={onSignOut} data-testid="sign-out">
            خروج
          </button>
        </>
      }
    />
  );
}
