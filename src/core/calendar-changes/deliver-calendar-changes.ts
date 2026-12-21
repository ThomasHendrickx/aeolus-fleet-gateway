/** Deliver persisted references only while their subscription still authorizes delivery. */
import type { CallSender } from '../mcp-in/ports.js';
import type { CalendarSubscription, CalendarSubscriptionAddress, CalendarSubscriptions } from './subscriptions.js';

type DeliveryAuthority =
  | { kind: 'authorized'; proxyCrewToken: string }
  | { kind: 'unavailable' }
  | { kind: 'refused' };

type DeliveryOutcome = 'accepted' | 'unavailable' | 'refused';

const CONTENT_TYPE = 'application/vnd.aeolus.calendar.change+json';
const TRANSIENT = new Set(['UNAVAILABLE', 'TIMEOUT', 'RATE_LIMITED', 'LEASE_ENDED', 'TOO_MANY_REQUESTS']);

export function createDeliverCalendarChanges(deps: {
  subscriptions: Pick<CalendarSubscriptions, 'find' | 'pending' | 'accept' | 'refuse'>;
  authorize: (subscription: CalendarSubscription) => Promise<DeliveryAuthority>;
  sender: CallSender;
}) {
  return async (subscription: CalendarSubscription): Promise<DeliveryOutcome> => {
    const id: CalendarSubscriptionAddress = { fleetId: subscription.fleetId, id: subscription.id };
    for (const change of await deps.subscriptions.pending(id)) {
      const current = await deps.subscriptions.find(subscription);
      if (current?.id !== subscription.id || current.refusal !== null) return 'accepted';
      const authority = await deps.authorize(current);
      if (authority.kind === 'unavailable') return 'unavailable';
      if (authority.kind === 'refused') {
        await deps.subscriptions.refuse(id, 'The subscription lost authority');
        return 'refused';
      }
      const result = await deps.sender.send(authority.proxyCrewToken, {
        to: current.subscriberShipId,
        contentType: CONTENT_TYPE,
        payload: JSON.stringify({ calendarId: change.calendarId, eventId: change.eventId, kind: change.kind }),
        idempotencyKey: change.idempotencyKey,
      });
      if (!result.isOk) {
        if (TRANSIENT.has(result.error.code)) return 'unavailable';
        await deps.subscriptions.refuse(id, result.error.code);
        return 'refused';
      }
      await deps.subscriptions.accept(id, change.idempotencyKey);
    }
    return 'accepted';
  };
}
