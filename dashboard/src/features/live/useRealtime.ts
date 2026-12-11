import { useCallback, useEffect, useRef, useState } from 'react';
import type { MapStore } from '../map/mapStore';
import { createRealtimeClient, type LinkStatus, type OrderEvent, type RealtimeClient } from './realtimeClient';
import type { ServerApi } from './serverApi';

const DEVICE_KEY = 'mishwar.device';

/** One id per browser tab, so a reload replaces its own old connection and nobody else's. */
function deviceId(): string {
  const known = sessionStorage.getItem(DEVICE_KEY);
  if (known) return known;
  const fresh = crypto.randomUUID();
  sessionStorage.setItem(DEVICE_KEY, fresh);
  return fresh;
}

interface RealtimeOptions {
  readonly api: ServerApi;
  readonly apiUrl: string;
  readonly mapStore: MapStore;
  readonly onOrderEvent: (event: OrderEvent) => void;
  readonly onConnected: () => void;
}

export function useRealtime({ api, apiUrl, mapStore, onOrderEvent, onConnected }: RealtimeOptions) {
  const [status, setStatus] = useState<LinkStatus>('connecting');
  const clientRef = useRef<RealtimeClient | null>(null);
  const clockOffsetRef = useRef(0);
  const handlers = useRef({ onOrderEvent, onConnected });
  useEffect(() => {
    handlers.current = { onOrderEvent, onConnected };
  });

  useEffect(() => {
    const client = createRealtimeClient({
      getTicket: () => api.getTicket(deviceId()),
      openSocket: (cityId, ticket, handlers) => {
        const url = `${apiUrl.replace(/^http/, 'ws')}/v1/realtime/${encodeURIComponent(cityId)}`;
        const ws = new WebSocket(url, ['minya.v1', ticket]);
        ws.onopen = handlers.onOpen;
        ws.onmessage = (event) => handlers.onMessage(event.data);
        ws.onclose = (event) => handlers.onClose(event.code);
        return ws;
      },
      onMapFrame: (frame) => {
        clockOffsetRef.current = frame.now - Date.now();
        mapStore.applyFrame(frame);
      },
      onOrderEvent: (event) => handlers.current.onOrderEvent(event),
      onStatus: (next) => {
        setStatus(next);
        if (next === 'up') handlers.current.onConnected();
      },
    });
    clientRef.current = client;
    client.setNetwork(navigator.onLine);
    client.start();
    const online = () => client.setNetwork(true);
    const offline = () => client.setNetwork(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      client.stop();
      clientRef.current = null;
    };
  }, [api, apiUrl, mapStore]);

  const serverNow = useCallback(() => Date.now() + clockOffsetRef.current, []);
  const takeOver = useCallback(() => clientRef.current?.start(), []);
  return { status, serverNow, takeOver };
}
