import type { driveMembership } from './drive-membership.js';
import type { DriveSubscriptionId } from './drive-ids.js';
import type { FleetId, ShipId } from '@aeolus-fleet/common';

export interface DriveSubscriptionKey {
  readonly fleetId: FleetId;
  readonly subscriberShipId: ShipId;
  readonly party: string;
  readonly folderId: string;
}

export interface DriveSubscriptionAddress {
  readonly fleetId: FleetId;
  readonly id: DriveSubscriptionId;
}

export interface DriveGrantBinding {
  readonly personShipId: ShipId;
  readonly proxyShipId: ShipId;
  readonly signedInAt: Date;
}

export interface DriveSubscription extends DriveSubscriptionKey, DriveSubscriptionAddress {
  readonly binding: DriveGrantBinding;
  readonly position: string | null;
  readonly nextCheckAt: Date;
  readonly syncedAt: Date | null;
  readonly missedSince: Date | null;
  readonly missedReason: string | null;
  readonly missedAt: Date | null;
  readonly refusal: string | null;
}

export interface PendingDriveSend {
  readonly idempotencyKey: string;
  readonly fileId: string;
  readonly kind: 'movedIn' | 'movedOut' | 'removed' | 'updated';
}

type Membership = ReturnType<typeof driveMembership>;

export interface DriveMembership {
  readonly fileId: string;
  readonly membership: Membership;
}

export interface DriveSubscriptions {
  add(input: DriveSubscriptionKey & DriveSubscriptionAddress & { binding: DriveGrantBinding; nextCheckAt: Date }): Promise<void>;
  find(key: DriveSubscriptionKey): Promise<DriveSubscription | undefined>;
  get(id: DriveSubscriptionAddress): Promise<DriveSubscription | undefined>;
  remove(id: DriveSubscriptionAddress): Promise<void>;
  schedule(id: DriveSubscriptionAddress, at: Date): Promise<void>;
  due(fleetId: FleetId, input: { at: Date; limit: number }): Promise<DriveSubscriptionAddress[]>;
  locked<T>(id: DriveSubscriptionAddress, run: () => Promise<T>): Promise<T | undefined>;
  pending(id: DriveSubscriptionAddress): Promise<readonly PendingDriveSend[]>;
  accept(id: DriveSubscriptionAddress, idempotencyKey: string): Promise<void>;
  refuse(id: DriveSubscriptionAddress, reason: string): Promise<void>;
  reset(id: DriveSubscriptionAddress, change: { from: string; at: Date; reason: string }): Promise<boolean>;
  known(id: DriveSubscriptionAddress, fileIds: readonly string[]): Promise<ReadonlyMap<string, Membership>>;
  advance(id: DriveSubscriptionAddress, change: { from: string | null; to: string; pending: readonly PendingDriveSend[]; membership: readonly DriveMembership[]; at: Date; syncedAt: Date }): Promise<boolean>;
}
