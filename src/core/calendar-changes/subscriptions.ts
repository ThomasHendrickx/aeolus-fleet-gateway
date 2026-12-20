import type { CalendarSubscriptionId } from './calendar-ids.js';
import type { FleetId, ShipId } from '@aeolus-fleet/common';

export interface CalendarSubscriptionKey {
  readonly fleetId: FleetId;
  readonly subscriberShipId: ShipId;
  readonly party: string;
  readonly calendarId: string;
}

export interface CalendarSubscriptionAddress {
  readonly fleetId: FleetId;
  readonly id: CalendarSubscriptionId;
}

export interface CalendarGrantBinding {
  readonly personShipId: ShipId;
  readonly proxyShipId: ShipId;
  readonly signedInAt: Date;
}

export interface CalendarSubscription extends CalendarSubscriptionKey, CalendarSubscriptionAddress {
  readonly binding: CalendarGrantBinding;
  readonly syncToken: string | null;
  readonly nextCheckAt: Date;
  readonly syncedAt: Date | null;
  readonly missedSince: Date | null;
  readonly missedReason: string | null;
  readonly missedAt: Date | null;
  readonly refusal: string | null;
}

export interface PendingCalendarSend {
  readonly calendarId: string;
  readonly idempotencyKey: string;
  readonly eventId: string;
  readonly kind: 'created' | 'updated' | 'cancelled';
}

export interface CalendarReference {
  readonly eventId: string;
  readonly version: string | null;
}

export interface CalendarSubscriptions {
  add(input: CalendarSubscriptionKey & CalendarSubscriptionAddress & { binding: CalendarGrantBinding; nextCheckAt: Date }): Promise<void>;
  find(key: CalendarSubscriptionKey): Promise<CalendarSubscription | undefined>;
  get(id: CalendarSubscriptionAddress): Promise<CalendarSubscription | undefined>;
  remove(id: CalendarSubscriptionAddress): Promise<void>;
  schedule(id: CalendarSubscriptionAddress, at: Date): Promise<void>;
  due(fleetId: FleetId, input: { at: Date; limit: number }): Promise<CalendarSubscriptionAddress[]>;
  locked<T>(id: CalendarSubscriptionAddress, run: () => Promise<T>): Promise<T | undefined>;
  pending(id: CalendarSubscriptionAddress): Promise<readonly PendingCalendarSend[]>;
  accept(id: CalendarSubscriptionAddress, idempotencyKey: string): Promise<void>;
  refuse(id: CalendarSubscriptionAddress, reason: string): Promise<void>;
  reset(id: CalendarSubscriptionAddress, change: { from: string; at: Date; reason: string }): Promise<boolean>;
  known(id: CalendarSubscriptionAddress, eventIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  advance(id: CalendarSubscriptionAddress, change: { from: string | null; to: string; pending: readonly PendingCalendarSend[]; references?: readonly CalendarReference[]; at: Date; syncedAt: Date }): Promise<boolean>;
}
