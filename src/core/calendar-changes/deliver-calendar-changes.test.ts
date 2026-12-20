import { calendarSubscriptionIdSchema } from './calendar-ids.js';
import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID, memoryConnectionStore } from '../../../test/support/fleet-fakes.js';
import { MATHILDE_SHIP_ID, JORIS_SHIP_ID, anAttioParty, aPartyGrant, ATTIO_CLIENT } from '../../../test/support/party-grant-fakes.js';
import { err, ok } from '../shared/result.js';
import { createCalendarAuthority } from './calendar-authority.js';
import { createDeliverCalendarChanges } from './deliver-calendar-changes.js';
import type { CalendarSubscription, PendingCalendarSend } from './subscriptions.js';

const at = new Date('2026-12-20T12:00:00Z');
const subscription: CalendarSubscription = {
  id: calendarSubscriptionIdSchema.parse('a72e56cb-9fac-43a8-b823-dff913292fb1'), fleetId: FLEET_ID, subscriberShipId: SHIP_ID, party: 'calendar',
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

it.each(['ended grant', 'owner change', 'retirement', 'lost reach'] as const)('does not send a stored change after %s', async (event) => {
  const connections = memoryConnectionStore();
  await connections.save({ fleetId: FLEET_ID, shipId: SHIP_ID, name: 'gateway', crewToken: 'fixture', crewedAt: at });
  const calendarUrl = 'https://calendarmcp.googleapis.com/mcp/v1';
  const party = anAttioParty({
    name: subscription.party, url: calendarUrl, proxyShipId: subscription.binding.proxyShipId,
    credential: { kind: 'personSignIn', client: { ...ATTIO_CLIENT, issuer: 'https://accounts.google.com', resource: calendarUrl } },
  });
  const person = { shipId: event === 'owner change' ? JORIS_SHIP_ID : MATHILDE_SHIP_ID, name: 'owner' };
  const grant = aPartyGrant({ party: 'calendar', signedInAt: at, personShipId: person.shipId });
  const authorityOf = createCalendarAuthority({
    connections, outsideParties: { isOn: () => Promise.resolve(true) }, parties: { find: () => Promise.resolve(party) },
    reach: { sendReach: () => Promise.resolve(ok({ isReachable: event !== 'retirement' && event !== 'lost reach' })) },
    checkPolicy: () => Promise.resolve('holds'),
    callGrantOf: () => Promise.resolve(event === 'ended grant' ? { kind: 'notSignedIn', person } : { kind: 'grant', person, grant }),
  });
  const sent: string[] = [];
  const refusals: string[] = [];
  const deliver = createDeliverCalendarChanges({
    subscriptions: {
      find: () => Promise.resolve(subscription), pending: () => Promise.resolve([pending]),
      accept: () => Promise.resolve(), refuse: (_id, reason) => { refusals.push(reason); return Promise.resolve(); },
    },
    authorize: authorityOf,
    sender: { send: (_credential, change) => { sent.push(change.idempotencyKey); return Promise.resolve(ok({ messageId: 'msg_01m3tbfspe96yf1rnr4ank9arg' })); } },
  });
  await expect(deliver(subscription)).resolves.toBe('refused');
  expect(sent).toEqual([]);
  expect(refusals).toEqual(['The subscription lost authority']);
});

it('records a definite core refusal without accepting the pending change', async () => {
  const refusals: string[] = [];
  const deliver = createDeliverCalendarChanges({
    subscriptions: {
      find: () => Promise.resolve(subscription), pending: () => Promise.resolve([pending]),
      accept: () => Promise.reject(new Error('Unexpected acceptance')),
      refuse: (_id, reason) => { refusals.push(reason); return Promise.resolve(); },
    },
    authorize: () => Promise.resolve({ kind: 'authorized', proxyCrewToken: 'fixture' }),
    sender: { send: () => Promise.resolve(err({ code: 'NOT_REACHABLE', message: 'Refused' })) },
  });
  await expect(deliver(subscription)).resolves.toBe('refused');
  expect(refusals).toEqual(['NOT_REACHABLE']);
});
