/** Deliver durable references under current subscription and provider authority. */
import type { FleetId, ShipId } from '@aeolus-fleet/common';

import type { CallSender } from '../mcp-in/ports.js';

type Authority = { kind: 'authorized'; proxyCrewToken: string } | { kind: 'unavailable' } | { kind: 'refused' };
type Prepared = { kind: 'send'; contentType: string; payload: string } | { kind: 'withheld' } | { kind: 'unavailable' };
type Outcome = 'accepted' | 'unavailable' | 'refused';

interface Address<Id> {
  readonly fleetId: FleetId;
  readonly id: Id;
}

const TRANSIENT = new Set(['UNAVAILABLE', 'TIMEOUT', 'RATE_LIMITED', 'LEASE_ENDED', 'TOO_MANY_REQUESTS']);

export function createDeliverOutsideChanges<
  Id extends string,
  Subscription extends Address<Id> & { subscriberShipId: ShipId; refusal: string | null },
  Change extends { idempotencyKey: string },
>(deps: {
  find: (subscription: Subscription) => Promise<Subscription | undefined>;
  pending: (address: Address<Id>) => Promise<readonly Change[]>;
  accept: (address: Address<Id>, key: string) => Promise<void>;
  refuse: (address: Address<Id>, reason: string) => Promise<void>;
  authorize: (subscription: Subscription) => Promise<Authority>;
  prepare: (subscription: Subscription, change: Change) => Promise<Prepared>;
  sender: CallSender;
}) {
  return async (subscription: Subscription, signal?: AbortSignal): Promise<Outcome> => {
    const address = { fleetId: subscription.fleetId, id: subscription.id };
    const isExpired = () => signal?.aborted === true;
    for (const change of await deps.pending(address)) {
      if (isExpired()) return 'unavailable';
      const current = await deps.find(subscription);
      if (current?.id !== subscription.id || current.refusal !== null) return 'accepted';
      if (isExpired()) return 'unavailable';
      const authority = await deps.authorize(current);
      if (authority.kind === 'unavailable') return 'unavailable';
      if (authority.kind === 'refused') {
        await deps.refuse(address, 'The subscription lost authority');
        return 'refused';
      }
      if (isExpired()) return 'unavailable';
      const prepared = await deps.prepare(current, change);
      if (prepared.kind === 'unavailable') return 'unavailable';
      if (isExpired()) return 'unavailable';
      if (prepared.kind === 'send') {
        const result = await deps.sender.send(authority.proxyCrewToken, {
          to: current.subscriberShipId, contentType: prepared.contentType,
          payload: prepared.payload, idempotencyKey: change.idempotencyKey,
        });
        if (!result.isOk) {
          if (TRANSIENT.has(result.error.code)) return 'unavailable';
          await deps.refuse(address, result.error.code);
          return 'refused';
        }
      }
      await deps.accept(address, change.idempotencyKey);
    }
    return 'accepted';
  };
}
