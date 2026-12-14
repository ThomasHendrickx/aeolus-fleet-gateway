import { describe, expect, it } from 'vitest';

import { FLEET_ID } from '../../../test/support/fleet-fakes.js';
import { ATTIO_CLIENT, aPartyGrant, anAttioParty } from '../../../test/support/party-grant-fakes.js';
import { createChangeSignInClient } from './change-sign-in-client.js';

describe('changing an added server’s OAuth client', () => {
  it.each([
    { clientId: ATTIO_CLIENT.clientId, losesGrant: false },
    { clientId: 'replacement', losesGrant: true },
  ])('preserves grants only for the same client id ($clientId)', async ({ clientId, losesGrant }) => {
    const grant = aPartyGrant();
    const current = { ...ATTIO_CLIENT, brokenAt: '2026-12-13T21:04:00.000Z' };
    const peopleTold: string[] = [];
    let held: typeof ATTIO_CLIENT = current;
    const change = createChangeSignInClient({
      find: () => Promise.resolve(anAttioParty({ credential: { kind: 'personSignIn', client: current } })),
      replace: ({ client }) => {
        held = client;
        return Promise.resolve({ ended: client.clientId === current.clientId ? [] : [grant.personShipId] });
      },
      check: () => Promise.resolve(true),
      tellSignInNeeded: ({ personShipId }) => {
        peopleTold.push(personShipId);
        return Promise.resolve();
      },
      newRevision: () => 'replacement-revision',
      clock: { now: () => new Date('2026-12-14T10:00:00.000Z') },
    });

    await expect(change({ fleetId: FLEET_ID, name: 'attio', clientId, clientSecret: 'new-secret', tokenEndpointAuthMethod: 'client_secret_post' })).resolves.toMatchObject({ isOk: true });
    expect(held.clientId).toBe(clientId);
    expect(held.clientSecret).toBe('new-secret');
    expect(held.brokenAt).toBeUndefined();
    expect(peopleTold).toEqual(losesGrant ? [grant.personShipId] : []);
  });
});
