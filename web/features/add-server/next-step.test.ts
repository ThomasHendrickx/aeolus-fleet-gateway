import { describe, expect, it } from 'vitest';

import { credentialOf, nextForSignIn, type SignInApi } from './next-step';

// Next from the client step hands the supplied secret to the gateway and
// never back: its answer and the owner step's form hold only the draft's id
// (oauth-fixed-clients Q1).

const SECRET = 'GOCSPX-the-client-secret';
const GOOGLE_URL = 'https://calendarmcp.googleapis.com/mcp/v1';
const OFFER = { issuer: 'https://accounts.google.com', isAutomaticOffered: false, hasRegistrationEndpoint: false, suppliedMethods: ['client_secret_post' as const, 'client_secret_basic' as const], isUrlOffered: false, isUrlDocumentOffered: false, fits: 'fixed' as const, scopes: ['https://www.googleapis.com/auth/calendar.readonly'], isOfflineAccessAsked: true };

/** The gateway's API as Next calls it, answering the read given and keeping what it was asked. */
function anApi(read: Awaited<ReturnType<SignInApi['parties']['readSignIn']['mutate']>>): SignInApi & { asked: unknown[] } {
  const asked: unknown[] = [];
  return {
    asked,
    parties: {
      readSignIn: { mutate: (input) => { asked.push(input); return Promise.resolve(read); } },
      ownerChoices: { query: () => Promise.resolve([{ shipId: 'shp_01m3tb1zgr5h2ffee12xnch8sw', name: 'thomas' }]) },
    },
  };
}

function aClientStepForm(): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries({ step: 'client', url: GOOGLE_URL, credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: '1234567890-abc.apps.googleusercontent.com', signInClientAuthMethod: 'client_secret_post', signInClientSecret: SECRET })) {
    form.append(name, value);
  }
  return form;
}

describe('Next from the client step with a supplied client (Q1)', () => {
  it('hands the secret to the gateway, and goes on to the owner step holding only the draft id', async () => {
    const api = anApi({ offer: OFFER, clientRefusal: null, clientSecretDraftId: 'a-draft-id' });

    const answer = await nextForSignIn(api, aClientStepForm());

    expect(api.asked).toMatchObject([{ url: GOOGLE_URL, client: { source: 'fixed', clientSecret: SECRET } }]);
    expect(answer).toMatchObject({ step: 'owner', fields: { signInClientSecretDraft: 'a-draft-id' } });
    expect(JSON.stringify(answer)).not.toContain(SECRET);
  });

  it('stays on the client step without the secret when the client does not fit', async () => {
    const api = anApi({ offer: OFFER, clientRefusal: { kind: 'noClientId' }, clientSecretDraftId: null });

    const answer = await nextForSignIn(api, aClientStepForm());

    expect(answer).toMatchObject({ step: 'client', refusal: { kind: 'noClientId' } });
    expect(JSON.stringify(answer)).not.toContain(SECRET);
  });
});

describe('the scopes kept, as adding the server sends them (oauth-fixed-clients Q3)', () => {
  function formOf(fields: Record<string, string>): FormData {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return form;
  }

  it('sends the scopes the client step kept, none when every one was unticked', () => {
    expect([credentialOf(formOf({ credentialKind: 'personSignIn', signInScopes: 'a b' })), credentialOf(formOf({ credentialKind: 'personSignIn', signInScopes: '' }))]).toEqual([
      { kind: 'personSignIn', keptScopes: ['a', 'b'] },
      { kind: 'personSignIn', keptScopes: [] },
    ]);
  });

  it('sends no scopes where no step listed them, so every one is asked', () => {
    expect(credentialOf(formOf({ credentialKind: 'personSignIn' }))).toEqual({ kind: 'personSignIn' });
  });
});
