import { describe, expect, it } from 'vitest';

import { clientRefusalTextOf } from './client-refusal';

// Why a chosen OAuth client does not fit, said in place on the client step (oauth-fixed-clients Q7, after-client-refused).

const GOOGLE = 'https://accounts.google.com';
const HOME_ASSISTANT = 'https://home.example.org';

describe('a client choice refused on the client step', () => {
  it("says Google does not accept a public client, the methods it states, and marks the authentication field (after-client-refused)", () => {
    expect(clientRefusalTextOf({ kind: 'methodNotStated', stated: ['client_secret_post', 'client_secret_basic'] }, { issuer: GOOGLE, method: 'none' })).toEqual({
      title: 'Google does not accept Public (no secret) for this client',
      description: 'accounts.google.com states Form secret or Basic only. Choose one and enter the secret.',
      field: 'authentication',
      fieldError: 'Not stated by the server: choose Form secret or Basic',
    });
  });

  it('names any other service by its host', () => {
    expect(clientRefusalTextOf({ kind: 'methodNotStated', stated: ['none'] }, { issuer: HOME_ASSISTANT, method: 'client_secret_basic' })).toMatchObject({
      title: 'home.example.org does not accept Basic for this client',
      description: 'home.example.org states Public (no secret) only. Choose it.',
      fieldError: 'Not stated by the server: choose Public (no secret)',
    });
  });

  it('asks for the client id, marking its field', () => {
    expect(clientRefusalTextOf({ kind: 'noClientId' }, { issuer: GOOGLE, method: 'client_secret_post' })).toEqual({ title: 'Enter the client id', description: 'Google shows it beside the client you created.', field: 'clientId', fieldError: 'Enter the client id' });
  });

  it('asks for the client secret, marking its field', () => {
    expect(clientRefusalTextOf({ kind: 'noClientSecret' }, { issuer: GOOGLE, method: 'client_secret_post' })).toEqual({ title: 'Enter the client secret', description: 'Form secret and Basic send a secret: Google shows it once, when you create the client.', field: 'secret', fieldError: 'Enter the client secret' });
  });

  it('names the other choices when automatic registration is not offered', () => {
    expect(clientRefusalTextOf({ kind: 'noDynamicRegistration' }, { issuer: GOOGLE, method: null })).toEqual({ title: 'accounts.google.com offers no automatic registration', description: 'It has no registration endpoint. Choose Supplied client or Gateway URL.', field: 'source', fieldError: null });
  });

  it('names the other choices when automatic registration cannot register a form secret client', () => {
    expect(clientRefusalTextOf({ kind: 'noFormSecretRegistration' }, { issuer: GOOGLE, method: null })).toEqual({ title: 'accounts.google.com cannot register a client with a form secret', description: 'Choose Supplied client or Gateway URL.', field: 'source', fieldError: null });
  });

  it('says a URL client does not fit a server that states no public client', () => {
    expect(clientRefusalTextOf({ kind: 'urlNotStated' }, { issuer: GOOGLE, method: null })).toEqual({ title: 'accounts.google.com does not state a public client, so a URL client id does not fit', description: 'Choose Supplied client.', field: 'source', fieldError: null });
  });

  it('says a metadata document does not fit a server that does not state client metadata documents', () => {
    expect(clientRefusalTextOf({ kind: 'documentNotStated' }, { issuer: HOME_ASSISTANT, method: null })).toEqual({ title: 'home.example.org does not state client metadata documents', description: 'Choose Plain URL, or another client.', field: 'urlMode', fieldError: null });
  });

  it('says a public client takes no secret', () => {
    expect(clientRefusalTextOf({ kind: 'secretForPublicClient' }, { issuer: HOME_ASSISTANT, method: 'none' })).toEqual({ title: 'A public client takes no secret', description: 'Choose Form secret or Basic to send one.', field: 'authentication', fieldError: null });
  });

  it('asks for a choice when none was made', () => {
    expect(clientRefusalTextOf({ kind: 'noChoice' }, { issuer: GOOGLE, method: null })).toEqual({ title: 'Choose the OAuth client', description: 'Nothing is chosen for you: pick the one that fits this server.', field: 'source', fieldError: null });
  });
});
