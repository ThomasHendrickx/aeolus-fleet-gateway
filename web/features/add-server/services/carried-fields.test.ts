import { describe, expect, it } from 'vitest';

import { carriedFieldsOf } from './carried-fields';

// What adding a server where each person signs in hands back to the browser: never the supplied client secret (oauth-fixed-clients Q1).

const SENT = { url: 'https://calendarmcp.googleapis.com/mcp/v1', credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'client', signInClientAuthMethod: 'client_secret_post', signInClientSecret: 'GOCSPX-a-secret' };

describe('the fields a step hands back', () => {
  it('keeps every field but the client secret', () => {
    expect(carriedFieldsOf(SENT, null)).toEqual({ url: SENT.url, credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'client', signInClientAuthMethod: 'client_secret_post' });
  });

  it('carries the seal the gateway answered in place of the secret', () => {
    expect(carriedFieldsOf(SENT, 'a-seal')).toEqual({ url: SENT.url, credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'client', signInClientAuthMethod: 'client_secret_post', signInClientSecretSeal: 'a-seal' });
  });
});
