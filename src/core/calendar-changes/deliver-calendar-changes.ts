/** Format Calendar references for the shared outside-change delivery flow. */
import type { CallSender } from '../mcp-in/ports.js';
import { createDeliverOutsideChanges } from '../outside-changes/deliver-outside-changes.js';
import type { CalendarSubscriptionId } from './calendar-ids.js';
import type { CalendarSubscription, CalendarSubscriptions, PendingCalendarSend } from './subscriptions.js';

type DeliveryAuthority =
  | { kind: 'authorized'; proxyCrewToken: string }
  | { kind: 'unavailable' }
  | { kind: 'refused' };

export function createDeliverCalendarChanges(deps: {
  subscriptions: Pick<CalendarSubscriptions, 'find' | 'pending' | 'accept' | 'refuse'>;
  authorize: (subscription: CalendarSubscription) => Promise<DeliveryAuthority>;
  sender: CallSender;
}) {
  return createDeliverOutsideChanges<CalendarSubscriptionId, CalendarSubscription, PendingCalendarSend>({
    ...deps.subscriptions, authorize: deps.authorize, sender: deps.sender,
    prepare: (_subscription, change) => Promise.resolve({
      kind: 'send', contentType: 'application/vnd.aeolus.calendar.change+json',
      payload: JSON.stringify({ calendarId: change.calendarId, eventId: change.eventId, kind: change.kind }),
    }),
  });
}
