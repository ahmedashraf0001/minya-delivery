// Exact wire types from docs/REALTIME_PROTOCOL.md (Admin frames)

export type CourierAvailability = 'free' | 'busy';

/**
 * CourierState = [courierId, st, ts, lat, lng, bearing, speed, accuracy, online]
 * - lat, lng: integer degrees * 1e6
 * - ts: unix milliseconds
 * - bearing: 0..359 degrees
 * - speed: dm/s
 * - accuracy: metres
 * - online: 0 | 1
 */
export type CourierStateTuple = readonly [
  courierId: string,
  st: CourierAvailability,
  ts: number,
  lat: number,
  lng: number,
  bearing: number,
  speed: number,
  accuracy: number,
  online: 0 | 1,
];

export interface AdminSnapFrame {
  readonly t: 'snap';
  readonly now: number;
  readonly c: readonly CourierStateTuple[];
}

export interface AdminDeltaFrame {
  readonly t: 'delta';
  readonly now: number;
  readonly c: readonly CourierStateTuple[];
  readonly gone: readonly string[];
}

export type AdminMapFrame = AdminSnapFrame | AdminDeltaFrame;
