import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { aPartyGrant, ATTIO_CLIENT } from '../../../test/support/party-grant-fakes.js';
import { err, ok } from '../shared/result.js';
import { createCalendarAccess } from './calendar-access.js';

const now = new Date('2026-12-20T12:00:00Z');
const expiry = new Date('2026-12-20T12:05:00Z');
const subscription = { fleetId: FLEET_ID, party: 'calendar', calendarId: 'watched', subscriberShipId: SHIP_ID };
const grant = aPartyGrant({ accessTokenEndsAt: expiry });
const authority = {
  kind: 'authorized' as const, grant, client: ATTIO_CLIENT, personShipId: grant.personShipId,
  proxyShipId: SHIP_ID, proxyCrewToken: 'fixture', signedInAt: grant.signedInAt,
};

it('uses the refreshed token only when the original grant still holds', async () => {
  const authorize = createCalendarAccess({
    authorityOf: () => Promise.resolve(authority), clock: { now: () => now },
    refreshGrant: () => Promise.resolve(ok({ ...grant, accessToken: 'refreshed' })),
  });
  await expect(authorize(subscription)).resolves.toMatchObject({ kind: 'authorized', accessToken: 'refreshed' });
});

it('refuses a grant replaced during refresh', async () => {
  const authorize = createCalendarAccess({
    authorityOf: () => Promise.resolve(authority), clock: { now: () => now },
    refreshGrant: () => Promise.resolve(ok({ ...grant, signedInAt: now })),
  });
  await expect(authorize(subscription)).resolves.toEqual({ kind: 'refused' });
});

it('treats a refresh server outage as retryable', async () => {
  const authorize = createCalendarAccess({
    authorityOf: () => Promise.resolve(authority), clock: { now: () => now },
    refreshGrant: () => Promise.resolve(err({ kind: 'unreachable', reason: 'timeout' })),
  });
  await expect(authorize(subscription)).resolves.toEqual({ kind: 'unavailable' });
});
