import type { CalendarChannelId, CalendarSubscriptionId } from './calendar-ids.js';
import type { FleetId } from '@aeolus-fleet/common';

import type { CalendarSubscriptionAddress } from './subscriptions.js';

export interface CalendarChannelAddress {
  readonly fleetId: FleetId;
  readonly id: CalendarChannelId;
}

export interface CalendarChannel extends CalendarChannelAddress {
  readonly subscriptionId: CalendarSubscriptionId;
  readonly verificationHash: string;
  readonly providerCalendarId: string | null;
  readonly resourceId: string | null;
  readonly expiresAt: Date;
}

export interface CalendarChannels {
  find(id: CalendarChannelAddress): Promise<CalendarChannel | undefined>;
  forSubscription(id: CalendarSubscriptionAddress): Promise<readonly CalendarChannel[]>;
  stage(channel: CalendarChannel): Promise<void>;
  bind(id: CalendarChannelAddress, binding: { resourceId: string; providerCalendarId: string; expiresAt: Date }): Promise<boolean>;
  remove(id: CalendarChannelAddress): Promise<void>;
}
