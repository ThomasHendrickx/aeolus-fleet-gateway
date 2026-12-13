import { describe, expect, it } from 'vitest';

import { ATTIO_CLIENT, anAttioParty } from '../../../test/support/party-grant-fakes.js';
import { shownPartyOf } from './shown-party.js';

describe("a server's sign-in scopes as any actor reads them (decision 0067, oauth-fixed-clients Q3)", () => {
  it('shows the list, the scopes kept from it, its issuer, and whether Google is asked for offline access', () => {
    const party = anAttioParty({ credential: { kind: 'personSignIn', client: { ...ATTIO_CLIENT, issuer: 'https://accounts.google.com', offeredScopes: ['calendar.readonly', 'calendar.events'], scope: 'calendar.events openid email' } } });

    expect(shownPartyOf(party)).toMatchObject({ signInScopes: { offered: ['calendar.readonly', 'calendar.events'], kept: ['calendar.events'], issuer: 'https://accounts.google.com', isOfflineAccessAsked: true } });
  });

  it('shows none for a server with a credential of its own', () => {
    expect(shownPartyOf(anAttioParty({ credential: { kind: 'bearer', token: 'a-token' } }))).toMatchObject({ signInScopes: null });
  });
});
