import type { DriveChannelId, DriveSubscriptionId } from './drive-ids.js';
import type { FleetId } from '@aeolus-fleet/common';

import type { DriveSubscriptionAddress } from './subscriptions.js';

export interface DriveChannelAddress {
  readonly fleetId: FleetId;
  readonly id: DriveChannelId;
}

export interface DriveChannel extends DriveChannelAddress {
  readonly subscriptionId: DriveSubscriptionId;
  readonly verificationHash: string;
  readonly resourceId: string | null;
  readonly expiresAt: Date;
}

export interface DriveChannels {
  find(id: DriveChannelAddress): Promise<DriveChannel | undefined>;
  forSubscription(id: DriveSubscriptionAddress): Promise<readonly DriveChannel[]>;
  stage(channel: DriveChannel): Promise<void>;
  bind(id: DriveChannelAddress, binding: { resourceId: string; expiresAt: Date }): Promise<boolean>;
  remove(id: DriveChannelAddress): Promise<void>;
}
