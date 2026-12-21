/** Google headers identify a staged channel but never supply its authority or recipient. */
import type { FleetId } from '@aeolus-fleet/common';

import type { Clock } from '../shared/clock.js';

type ReconcileOutcome = 'accepted' | 'unavailable' | 'refused';

export function createGoogleNotification<ChannelId, SubscriptionId>(deps: {
  clock: Clock;
  channels: {
    find(address: { fleetId: FleetId; id: ChannelId }): Promise<{
      fleetId: FleetId; subscriptionId: SubscriptionId; resourceId: string | null;
      verificationHash: string; expiresAt: Date;
    } | undefined>;
  };
  verifies: (received: string, hash: string) => boolean;
  reconcile: (id: { fleetId: FleetId; id: SubscriptionId }, signal?: AbortSignal) => Promise<ReconcileOutcome>;
}) {
  return async (input: { fleetId: FleetId; channelId: ChannelId; verification: string; resourceId: string }, signal?: AbortSignal): Promise<ReconcileOutcome | 'unknown'> => {
    const channel = await deps.channels.find({ fleetId: input.fleetId, id: input.channelId });
    if (channel?.fleetId !== input.fleetId || channel.expiresAt <= deps.clock.now() ||
        !deps.verifies(input.verification, channel.verificationHash)) return 'unknown';
    // Google may call before watch answered. Reconciliation starts only once the resource is bound.
    if (channel.resourceId === null) return 'unavailable';
    if (channel.resourceId !== input.resourceId) return 'unknown';
    return deps.reconcile({ fleetId: channel.fleetId, id: channel.subscriptionId }, signal);
  };
}
