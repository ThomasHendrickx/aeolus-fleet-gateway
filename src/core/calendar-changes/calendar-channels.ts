import type { FleetId } from '@aeolus-fleet/common';

import type { CalendarSubscriptionId } from './subscriptions.js';

export interface CalendarChannel {
  readonly fleetId: FleetId;
  readonly id: string;
  readonly subscriptionId: string;
  readonly verificationHash: string;
  readonly providerCalendarId: string | null;
  readonly resourceId: string | null;
  readonly expiresAt: Date;
}

export interface CalendarChannels {
  find(id: CalendarSubscriptionId): Promise<CalendarChannel | undefined>;
  forSubscription(id: CalendarSubscriptionId): Promise<readonly CalendarChannel[]>;
  stage(channel: CalendarChannel): Promise<void>;
  bind(id: CalendarSubscriptionId, binding: { resourceId: string; providerCalendarId: string; expiresAt: Date }): Promise<boolean>;
  remove(id: CalendarSubscriptionId): Promise<void>;
}
