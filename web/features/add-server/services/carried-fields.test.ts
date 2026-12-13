import { describe, expect, it } from 'vitest';

import { carriedFieldsOf } from './carried-fields';

// What adding a server where each person signs in hands back to the browser: never the supplied client secret (oauth-fixed-clients Q1).

const SENT = { url: 'https://calendarmcp.googleapis.com/mcp/v1', credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'client', signInClientAuthMethod: 'client_secret_post', signInClientSecret: 'GOCSPX-a-secret' };

describe('the fields a step hands back', () => {
  it('keeps every field but the client secret', () => {
    expect(carriedFieldsOf(SENT, null)).toEqual({ url: SENT.url, credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'client', signInClientAuthMethod: 'client_secret_post' });
  });

  it("carries the id of the draft the gateway kept the secret in, in the secret's place", () => {
    expect(carriedFieldsOf(SENT, 'a-draft-id')).toEqual({ url: SENT.url, credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'client', signInClientAuthMethod: 'client_secret_post', signInClientSecretDraft: 'a-draft-id' });
  });
});
