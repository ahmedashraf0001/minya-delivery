import type { CourierAvailability } from '../map/protocol';

export interface CourierListItem {
  readonly id: string;
  readonly name: string;
  readonly status: CourierAvailability;
  readonly online: boolean;
  readonly distanceM: number | null;
  readonly cashFloatPiastres?: number;
  readonly floatInsufficient?: boolean;
  readonly lastSeenTs?: number;
  readonly eligible: boolean;
}
