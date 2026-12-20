/** Keep each provider position with the references and sends learned from it. */
import type { Clock } from '../shared/clock.js';
import type { CalendarReference, CalendarSubscription, CalendarSubscriptions, PendingCalendarSend } from './subscriptions.js';

interface EventReference {
  readonly id: string;
  readonly etag?: string | undefined;
  readonly status?: string | undefined;
  readonly created?: string | undefined;
  readonly updated?: string | undefined;
}

type CalendarPage =
  | { kind: 'page'; canReadEvents: boolean; events: readonly EventReference[]; pageToken?: string; syncToken?: string }
  | { kind: 'invalidSyncToken' | 'refused' | 'unavailable' };

export type ListCalendarChanges = (request: {
  calendarId: string; accessToken: string; syncToken?: string; pageToken?: string;
}) => Promise<CalendarPage>;

type SyncOutcome = 'current' | 'unavailable' | 'refused';
const RESUME_AFTER_MS = 30_000;

export function createCalendarSync(deps: {
  clock: Clock;
  list: ListCalendarChanges;
  subscriptions: Pick<CalendarSubscriptions, 'reset' | 'known' | 'advance'>;
  hash: (text: string) => string;
}) {
  return async ({ subscription, accessToken, resourceId, providerCalendarId }: {
    subscription: CalendarSubscription; accessToken: string; resourceId: string; providerCalendarId: string;
  }): Promise<SyncOutcome> => {
    const id = { fleetId: subscription.fleetId, id: subscription.id };
    let position = subscription.syncToken;
    let pageToken: string | undefined;
    const pending: PendingCalendarSend[] = [];
    const references: CalendarReference[] = [];
    const seenPages = new Set<string>();
    for (;;) {
      const page = await deps.list({
        calendarId: subscription.calendarId, accessToken,
        ...(position === null ? {} : { syncToken: position }),
        ...(pageToken === undefined ? {} : { pageToken }),
      });
      if (page.kind === 'invalidSyncToken' && position !== null) {
        if (!(await deps.subscriptions.reset(id, { from: position, at: deps.clock.now(), reason: 'invalidSyncToken' }))) return 'unavailable';
        position = null;
        pageToken = undefined;
        seenPages.clear();
        pending.length = 0;
        references.length = 0;
        continue;
      }
      if (page.kind === 'refused') return 'refused';
      if (page.kind !== 'page') return 'unavailable';
      if (!page.canReadEvents) return 'refused';
      const known = position === null ? new Map<string, string>() : await deps.subscriptions.known(id, page.events.map(({ id: eventId }) => eventId));
      for (const event of page.events) {
        const previous = known.get(event.id);
        const isCancelled = event.status === 'cancelled';
        const version = isCancelled ? previous : event.etag;
        if (version === undefined) continue;
        references.push({ eventId: event.id, version: isCancelled ? null : version });
        if (position === null || (!isCancelled && version === previous)) continue;
        const kind = changeKindOf(event);
        pending.push({
          eventId: event.id, kind, calendarId: providerCalendarId,
          idempotencyKey: deps.hash(JSON.stringify(['calendar', subscription.fleetId, subscription.binding.proxyShipId,
            subscription.subscriberShipId, resourceId, event.id, kind, event.etag ?? version])),
        });
      }
      if (page.syncToken !== undefined) {
        const wasCommitted = await deps.subscriptions.advance(id, {
          from: position, to: page.syncToken, pending, references,
          syncedAt: deps.clock.now(),
          at: new Date(deps.clock.now().getTime() + RESUME_AFTER_MS),
        });
        return wasCommitted ? 'current' : 'unavailable';
      }
      pageToken = page.pageToken;
      if (pageToken === undefined || seenPages.has(pageToken)) return 'unavailable';
      seenPages.add(pageToken);
    }
  };
}

function changeKindOf(event: EventReference): PendingCalendarSend['kind'] {
  if (event.status === 'cancelled') return 'cancelled';
  if (event.created !== undefined && event.created === event.updated) return 'created';
  return 'updated';
}
