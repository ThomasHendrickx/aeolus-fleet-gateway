import { calendarSubscriptionIdSchema } from './calendar-ids.js';
import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { MATHILDE_SHIP_ID } from '../../../test/support/party-grant-fakes.js';
import { createCalendarSync } from './calendar-sync.js';
import type { CalendarSubscription } from './subscriptions.js';

const at = new Date('2026-12-20T12:00:00Z');
const subscription: CalendarSubscription = {
  id: calendarSubscriptionIdSchema.parse('a72e56cb-9fac-43a8-b823-dff913292fb1'), fleetId: FLEET_ID, subscriberShipId: SHIP_ID, party: 'calendar',
  calendarId: 'calendar@example.test', binding: { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt: at },
  syncToken: 'expired-position', nextCheckAt: at, syncedAt: null, missedSince: null, missedReason: null, missedAt: null, refusal: null,
};

it('records a missed window and rebuilds the baseline after a sync token expires', async () => {
  const state: { token: string | null; missedAt: Date | null } = { token: subscription.syncToken, missedAt: null };
  const sync = createCalendarSync({
    clock: { now: () => at },
    list: ({ syncToken }) => Promise.resolve(syncToken === 'expired-position' ? { kind: 'invalidSyncToken' } : {
      kind: 'page', canReadEvents: true, events: [{ id: 'history-1', etag: '"1"' }], syncToken: 'fresh-position',
    }),
    subscriptions: {
      reset: (_id, change) => {
        state.missedAt = change.at;
        state.token = null;
        return Promise.resolve(true);
      },
      known: () => Promise.resolve(new Map()),
      advance: (_id, change) => {
        expect(change.pending).toEqual([]);
        expect(change.references).toEqual([{ eventId: 'history-1', version: '"1"' }]);
        state.token = change.to;
        return Promise.resolve(true);
      },
    },
    hash: (text) => text,
  });
  await expect(sync({ subscription, accessToken: 'fixture', resourceId: 'calendar-resource', providerCalendarId: 'calendar@example.test' })).resolves.toBe('current');
  expect(state).toEqual({ token: 'fresh-position', missedAt: at });
});

it('uses the same change request when Calendar filters resolve to the same calendar', async () => {
  const requests: unknown[] = [];
  const sync = createCalendarSync({
    clock: { now: () => at },
    list: () => Promise.resolve({ kind: 'page', canReadEvents: true, events: [{ id: 'event-1', etag: '"2"' }], syncToken: 'next' }),
    subscriptions: {
      reset: () => Promise.resolve(false),
      known: () => Promise.resolve(new Map([['event-1', '"1"']])),
      advance: (_id, change) => { requests.push(change.pending); return Promise.resolve(true); },
    },
    hash: (text) => text,
  });
  const calendar = { accessToken: 'fixture', resourceId: 'calendar-resource', providerCalendarId: 'owner@example.test' };

  await sync({ ...calendar, subscription });
  await sync({ ...calendar, subscription: { ...subscription, calendarId: 'primary' } });
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0]).toEqual([expect.objectContaining({ calendarId: calendar.providerCalendarId, eventId: 'event-1' })]);
});

it('labels a new event as created when its provider timestamps match', async () => {
  const requests: unknown[] = [];
  const sync = createCalendarSync({
    clock: { now: () => at },
    list: () => Promise.resolve({ kind: 'page', canReadEvents: true, events: [
      { id: 'new-event', etag: '"1"', created: at.toISOString(), updated: at.toISOString() },
    ], syncToken: 'next' }),
    subscriptions: {
      reset: () => Promise.resolve(false),
      known: () => Promise.resolve(new Map()),
      advance: (_id, change) => { requests.push(change.pending); return Promise.resolve(true); },
    },
    hash: (text) => text,
  });
  await sync({ subscription, accessToken: 'fixture', resourceId: 'calendar-resource', providerCalendarId: 'owner@example.test' });
  expect(requests[0]).toEqual([expect.objectContaining({ eventId: 'new-event', kind: 'created' })]);
});
