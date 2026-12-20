import { expect, it } from 'vitest';

import { FLEET_ID, memoryConnectionStore, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { anAttioParty, aPartyGrant, ATTIO_CLIENT, MATHILDE_SHIP_ID } from '../../../test/support/party-grant-fakes.js';
import { ok } from '../shared/result.js';
import { createCalendarAuthority } from './calendar-authority.js';

const CALENDAR_URL = 'https://calendarmcp.googleapis.com/mcp/v1';
const party = anAttioParty({
  name: 'calendar',
  url: CALENDAR_URL,
  credential: { kind: 'personSignIn', client: { ...ATTIO_CLIENT, issuer: 'https://accounts.google.com', resource: CALENDAR_URL } },
});
const grant = aPartyGrant({ party: 'calendar', accessTokenEndsAt: null });

async function aSubscription() {
  const connections = memoryConnectionStore();
  await connections.save({ fleetId: FLEET_ID, shipId: SHIP_ID, name: 'gateway', crewToken: 'gateway-fixture', crewedAt: grant.signedInAt });
  const state = { isReachable: true, isEnabled: true, hasPartyScope: true, grant };
  const authorityOf = createCalendarAuthority({
    connections,
    outsideParties: { isOn: () => Promise.resolve(state.isEnabled) },
    parties: { find: () => Promise.resolve(party) },
    reach: { sendReach: () => Promise.resolve(ok({ isReachable: state.isReachable })) },
    checkPolicy: () => Promise.resolve(state.hasPartyScope ? "holds" : "lacks"),
    callGrantOf: () => Promise.resolve({ kind: 'grant', grant: state.grant, person: { shipId: state.grant.personShipId, name: 'mathilde' } }),
  });
  const subscription = { fleetId: FLEET_ID, party: 'calendar', subscriberShipId: SHIP_ID };

  return { authorityOf, subscription, state };
}

it('refuses authority after the subscriber loses send reach to the party', async () => {
  const { authorityOf, subscription, state } = await aSubscription();

  await expect(authorityOf(subscription)).resolves.toMatchObject({
    kind: 'authorized', personShipId: MATHILDE_SHIP_ID, signedInAt: grant.signedInAt,
  });
  state.isReachable = false;
  await expect(authorityOf(subscription)).resolves.toEqual({ kind: 'refused' });
});

it('refuses authority when the fleet disables outside parties', async () => {
  const { authorityOf, subscription, state } = await aSubscription();
  state.isEnabled = false;

  await expect(authorityOf(subscription)).resolves.toEqual({ kind: 'refused' });
});

it('requires a new subscription after the bound grant is replaced', async () => {
  const { authorityOf, subscription, state } = await aSubscription();
  const authorized = await authorityOf(subscription);
  expect(authorized.kind).toBe('authorized');
  if (authorized.kind !== 'authorized') return;
  state.grant = { ...grant, signedInAt: new Date('2026-10-29T14:00:00.000Z') };

  await expect(authorityOf({ ...subscription, binding: authorized })).resolves.toEqual({ kind: 'refused' });
});

it('refuses authority when the subscriber lacks a scope required by the party', async () => {
  const { authorityOf, subscription, state } = await aSubscription();
  state.hasPartyScope = false;

  await expect(authorityOf(subscription)).resolves.toEqual({ kind: 'refused' });
});
