import { beforeEach, describe, expect, it } from 'vitest';

import { FLEET_ID } from '../../../test/support/fleet-fakes.js';
import { memoryPartyStore } from '../../../test/support/party-fakes.js';
import { ATTIO_CLIENT, anAttioParty } from '../../../test/support/party-grant-fakes.js';
import { createChangeSignInScopes } from './change-sign-in-scopes.js';

const CALENDAR_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const CALENDAR_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const GOOGLE_CLIENT = { ...ATTIO_CLIENT, issuer: 'https://accounts.google.com', offeredScopes: [CALENDAR_READ, CALENDAR_EVENTS], scope: `${CALENDAR_READ} openid email` };

let parties: ReturnType<typeof memoryPartyStore>;
let changing: ReturnType<typeof createChangeSignInScopes>;

beforeEach(async () => {
  parties = memoryPartyStore();
  await parties.save(anAttioParty({ name: 'google-calendar', credential: { kind: 'personSignIn', client: GOOGLE_CLIENT } }));
  changing = createChangeSignInScopes({ parties });
});

describe("a person with fleet:manage changes the scopes kept on the server's page (decision 0067, oauth-fixed-clients Q3)", () => {
  it("keeps the scopes chosen from the server's list, with those asked beside it, for each next sign-in", async () => {
    const changed = await changing({ fleetId: FLEET_ID, name: 'google-calendar', keptScopes: [CALENDAR_EVENTS, CALENDAR_READ] });

    expect(changed).toEqual({ isOk: true, value: { offered: [CALENDAR_READ, CALENDAR_EVENTS], kept: [CALENDAR_READ, CALENDAR_EVENTS], issuer: 'https://accounts.google.com', isOfflineAccessAsked: true } });
    await expect(parties.find(FLEET_ID, 'google-calendar')).resolves.toMatchObject({ credential: { client: { scope: `${CALENDAR_READ} ${CALENDAR_EVENTS} openid email`, clientSecret: 'secret-1' } } });
  });

  it("refuses a scope outside the server's list, changing nothing", async () => {
    const changed = await changing({ fleetId: FLEET_ID, name: 'google-calendar', keptScopes: ['https://www.googleapis.com/auth/drive'] });

    expect(changed).toMatchObject({ isOk: false, error: { kind: 'SCOPE_NOT_OFFERED', message: 'The server does not list the scope https://www.googleapis.com/auth/drive: only scopes from its list are asked for' } });
    await expect(parties.find(FLEET_ID, 'google-calendar')).resolves.toMatchObject({ credential: { client: { scope: `${CALENDAR_READ} openid email` } } });
  });

  it('refuses, changing nothing, when the party was replaced under the same name after it was read', async () => {
    const replacing = createChangeSignInScopes({
      parties: {
        find: async (fleetId, name) => {
          const read = await parties.find(fleetId, name);
          await parties.remove(fleetId, name);
          await parties.save(anAttioParty({ name: 'google-calendar', requestId: 'another-request', credential: { kind: 'personSignIn', client: { ...GOOGLE_CLIENT, clientId: 'another-client' } } }));
          return read;
        },
        keepSignInScope: (party, change) => parties.keepSignInScope(party, change),
      },
    });

    const changed = await replacing({ fleetId: FLEET_ID, name: 'google-calendar', keptScopes: [CALENDAR_EVENTS] });

    expect(changed).toMatchObject({ isOk: false, error: { kind: 'CONFLICT' } });
    await expect(parties.find(FLEET_ID, 'google-calendar')).resolves.toMatchObject({ requestId: 'another-request', credential: { client: { scope: `${CALENDAR_READ} openid email` } } });
  });

  it('refuses a party the fleet does not have', async () => {
    await expect(changing({ fleetId: FLEET_ID, name: 'nobody', keptScopes: [] })).resolves.toMatchObject({ isOk: false, error: { kind: 'NO_SUCH_PARTY' } });
  });

  it('refuses a server where nobody signs in for themselves', async () => {
    await parties.save(anAttioParty({ name: 'crm', credential: { kind: 'bearer', token: 'a-token' } }));

    await expect(changing({ fleetId: FLEET_ID, name: 'crm', keptScopes: [] })).resolves.toMatchObject({ isOk: false, error: { kind: 'NO_SIGN_IN' } });
  });
});
