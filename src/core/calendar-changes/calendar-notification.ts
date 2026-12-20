import type { CalendarChannelId } from './calendar-ids.js';
/** Google headers identify a staged channel but never supply its authority or recipient. */
import type { FleetId } from '@aeolus-fleet/common';

import type { Clock } from '../shared/clock.js';
import type { CalendarChannels } from './calendar-channels.js';
import type { CalendarSubscriptionAddress } from './subscriptions.js';

type ReconcileOutcome = 'accepted' | 'unavailable' | 'refused';

export function createCalendarNotification(deps: {
  clock: Clock;
  channels: Pick<CalendarChannels, 'find'>;
  verifies: (received: string, hash: string) => boolean;
  reconcile: (id: CalendarSubscriptionAddress) => Promise<ReconcileOutcome>;
}) {
  return async (input: { fleetId: FleetId; channelId: CalendarChannelId; verification: string; resourceId: string }): Promise<ReconcileOutcome | 'unknown'> => {
    const channel = await deps.channels.find({ fleetId: input.fleetId, id: input.channelId });
    if (channel?.fleetId !== input.fleetId || channel.expiresAt <= deps.clock.now() ||
        !deps.verifies(input.verification, channel.verificationHash)) return 'unknown';
    // Google may call before watch answered. Reconciliation starts only once the resource is bound.
    if (channel.resourceId === null) return 'unavailable';
    if (channel.resourceId !== input.resourceId) return 'unknown';
    return deps.reconcile({ fleetId: channel.fleetId, id: channel.subscriptionId });
  };
}
