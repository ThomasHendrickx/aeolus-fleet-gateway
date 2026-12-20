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

it('refuses authority after the subscriber loses send reach to the party', async () => {
  const connections = memoryConnectionStore();
  await connections.save({ fleetId: FLEET_ID, shipId: SHIP_ID, name: 'gateway', crewToken: 'gateway-fixture', crewedAt: grant.signedInAt });
  let isReachable = true;
  const authorityOf = createCalendarAuthority({
    connections,
    outsideParties: { isOn: () => Promise.resolve(true) },
    parties: { find: () => Promise.resolve(party) },
    reach: { sendReach: () => Promise.resolve(ok({ isReachable })) },
    callGrantOf: () => Promise.resolve({ kind: 'grant', grant, person: { shipId: MATHILDE_SHIP_ID, name: 'mathilde' } }),
  });
  const subscription = { fleetId: FLEET_ID, party: 'calendar', subscriberShipId: SHIP_ID };

  await expect(authorityOf(subscription)).resolves.toMatchObject({
    kind: 'authorized', personShipId: MATHILDE_SHIP_ID, signedInAt: grant.signedInAt,
  });
  isReachable = false;
  await expect(authorityOf(subscription)).resolves.toEqual({ kind: 'refused' });
});
