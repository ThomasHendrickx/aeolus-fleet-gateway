import type { FleetId, ShipId } from '@aeolus-fleet/common';

export interface CalendarSubscriptionKey {
  readonly fleetId: FleetId;
  readonly subscriberShipId: ShipId;
  readonly party: string;
  readonly calendarId: string;
}

export interface CalendarSubscriptionId {
  readonly fleetId: FleetId;
  readonly id: string;
}

export interface CalendarGrantBinding {
  readonly personShipId: ShipId;
  readonly proxyShipId: ShipId;
  readonly signedInAt: Date;
}

export interface CalendarSubscription extends CalendarSubscriptionKey, CalendarSubscriptionId {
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
  add(input: CalendarSubscriptionKey & CalendarSubscriptionId & { binding: CalendarGrantBinding; nextCheckAt: Date }): Promise<void>;
  find(key: CalendarSubscriptionKey): Promise<CalendarSubscription | undefined>;
  get(id: CalendarSubscriptionId): Promise<CalendarSubscription | undefined>;
  remove(id: CalendarSubscriptionId): Promise<void>;
  schedule(id: CalendarSubscriptionId, at: Date): Promise<void>;
  due(fleetId: FleetId, input: { at: Date; limit: number }): Promise<CalendarSubscriptionId[]>;
  locked<T>(id: CalendarSubscriptionId, run: () => Promise<T>): Promise<T | undefined>;
  pending(id: CalendarSubscriptionId): Promise<readonly PendingCalendarSend[]>;
  accept(id: CalendarSubscriptionId, idempotencyKey: string): Promise<void>;
  refuse(id: CalendarSubscriptionId, reason: string): Promise<void>;
  reset(id: CalendarSubscriptionId, change: { from: string; at: Date; reason: string }): Promise<boolean>;
  known(id: CalendarSubscriptionId, eventIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  advance(id: CalendarSubscriptionId, change: { from: string | null; to: string; pending: readonly PendingCalendarSend[]; references?: readonly CalendarReference[]; at: Date; syncedAt: Date }): Promise<boolean>;
}
