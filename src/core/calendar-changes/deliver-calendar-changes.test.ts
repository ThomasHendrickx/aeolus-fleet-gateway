import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { MATHILDE_SHIP_ID } from '../../../test/support/party-grant-fakes.js';
import { err, ok } from '../shared/result.js';
import { createDeliverCalendarChanges } from './deliver-calendar-changes.js';
import type { CalendarSubscription, PendingCalendarSend } from './subscriptions.js';

const at = new Date('2026-12-20T12:00:00Z');
const subscription: CalendarSubscription = {
  id: 'a72e56cb-9fac-43a8-b823-dff913292fb1', fleetId: FLEET_ID, subscriberShipId: SHIP_ID, party: 'calendar',
  calendarId: 'calendar@example.test', binding: { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt: at },
  syncToken: 'position', nextCheckAt: at, syncedAt: null, missedSince: null, missedReason: null, missedAt: null, refusal: null,
};
const pending: PendingCalendarSend = { calendarId: subscription.calendarId, eventId: 'event-1', kind: 'updated', idempotencyKey: 'stable-key' };

it('retries the same request after core stores it and the answer is lost', async () => {
  const stored = new Map<string, string>();
  let queue = [pending];
  let isFirstAttempt = true;
  const deps: Parameters<typeof createDeliverCalendarChanges>[0] = {
    subscriptions: {
      find: () => Promise.resolve(subscription),
      pending: () => Promise.resolve(queue),
      accept: () => { queue = []; return Promise.resolve(); },
      refuse: () => Promise.reject(new Error('Unexpected refusal')),
    },
    authorize: () => Promise.resolve({ kind: 'authorized', proxyCrewToken: 'proxy-fixture' }),
    sender: {
      send: (_credential, request) => {
        stored.set(request.idempotencyKey, request.payload);
        if (isFirstAttempt) {
          isFirstAttempt = false;
          return Promise.resolve(err({ code: 'UNAVAILABLE', message: 'Reply lost' }));
        }
        return Promise.resolve(ok({ messageId: 'msg_01m3tbfspe96yf1rnr4ank9arg' }));
      },
    },
  };

  await expect(createDeliverCalendarChanges(deps)(subscription)).resolves.toBe('unavailable');
  expect(queue).toEqual([pending]);
  await expect(createDeliverCalendarChanges(deps)(subscription)).resolves.toBe('accepted');
  expect(queue).toEqual([]);
  expect(stored).toEqual(new Map([[pending.idempotencyKey, JSON.stringify({
    calendarId: subscription.calendarId, eventId: pending.eventId, kind: pending.kind,
  })]]));
});
