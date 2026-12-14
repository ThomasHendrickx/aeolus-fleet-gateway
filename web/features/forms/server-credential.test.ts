import { describe, expect, it } from 'vitest';

import { addedServerCredentialOf, serverCredentialOf } from './server-credential';

const TYPED = { token: 'crm-token', clientId: 'gw', clientSecret: 's3cret', issuer: 'https://auth.example.com', scope: '' };

describe("an outside MCP server's credential, as a form sends it", () => {
  it('is none for a server that asks for no credential, whatever else was typed (aeolus-fleet#1153)', () => {
    expect(serverCredentialOf({ ...TYPED, credentialKind: 'none' })).toEqual({ kind: 'none' });
  });

  it('is the bearer token typed', () => {
    expect(serverCredentialOf({ ...TYPED, credentialKind: 'bearer' })).toEqual({ kind: 'bearer', token: 'crm-token' });
  });

  it('is the client credentials typed, with no scope when none was typed', () => {
    expect(serverCredentialOf({ ...TYPED, credentialKind: 'clientCredentials' })).toEqual({ kind: 'clientCredentials', clientId: 'gw', clientSecret: 's3cret', issuer: 'https://auth.example.com' });
  });

  it('is the client credentials typed, with the scope typed', () => {
    expect(serverCredentialOf({ ...TYPED, credentialKind: 'clientCredentials', scope: 'mcp' })).toEqual({ kind: 'clientCredentials', clientId: 'gw', clientSecret: 's3cret', issuer: 'https://auth.example.com', scope: 'mcp' });
  });
});

describe("a new outside MCP server's credential, as the add page sends it (decision 0067)", () => {
  it('is each person signing in, whatever else was typed', () => {
    expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn' })).toEqual({ kind: 'personSignIn' });
  });

  it('is the credential typed for any other kind', () => {
    expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'bearer' })).toEqual({ kind: 'bearer', token: 'crm-token' });
  });

  it('is never each person signing in on a form that offers only the vault credentials', () => {
    expect(serverCredentialOf({ ...TYPED, credentialKind: 'personSignIn' })).toEqual({ kind: 'bearer', token: 'crm-token' });
  });
});


describe('a supplied client secret the gateway kept as a draft (oauth-fixed-clients Q1)', () => {
  it("sends the draft's id in place of the secret, the secret never sent", () => {
    expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'dedicated', signInClientSecretDraft: 'a-draft-id', signInClientAuthMethod: 'client_secret_post' })).toEqual({ kind: 'personSignIn', client: { source: 'fixed', clientId: 'dedicated', clientSecret: null, clientSecretDraftId: 'a-draft-id', tokenEndpointAuthMethod: 'client_secret_post' } });
  });
});

describe('the supplied sign-in client form', () => {
  it.each(['none', 'client_secret_post', 'client_secret_basic'])('carries the explicitly selected %s method', (tokenEndpointAuthMethod) => {
    expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn', signInClientSource: 'fixed', signInClientId: 'dedicated', signInClientSecret: 'secret', signInClientAuthMethod: tokenEndpointAuthMethod })).toEqual({ kind: 'personSignIn', client: { source: 'fixed', clientId: 'dedicated', clientSecret: tokenEndpointAuthMethod === 'none' ? null : 'secret', tokenEndpointAuthMethod } });
  });
});


it('carries a plain gateway URL choice without supplied identity or secret fields', () => {
  expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn', signInClientSource: 'url', signInClientId: 'ignored', signInClientSecret: 'ignored', signInClientAuthMethod: 'client_secret_basic' })).toEqual({ kind: 'personSignIn', client: { source: 'url', mode: 'plain' } });
});

it.each([
  ['plain', 'plain'],
  ['document', 'document'],
  [undefined, 'plain'],
] as const)('carries the gateway URL mode %s as %s', (signInClientUrlMode, mode) => {
  expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn', signInClientSource: 'url', ...(signInClientUrlMode === undefined ? {} : { signInClientUrlMode }) })).toEqual({ kind: 'personSignIn', client: { source: 'url', mode } });
});

describe('the scopes the person adding a server kept (oauth-fixed-clients Q3)', () => {
  it('sends the scopes kept beside the client', () => {
    expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn', signInClientSource: 'url', signInScopes: 'calendar.readonly calendar.events' })).toEqual({ kind: 'personSignIn', client: { source: 'url', mode: 'plain' }, keptScopes: ['calendar.readonly', 'calendar.events'] });
  });

  it('sends none kept when every scope was unticked', () => {
    expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn', signInScopes: '' })).toEqual({ kind: 'personSignIn', keptScopes: [] });
  });

  it('sends no scopes before the client step listed them, so every one is asked', () => {
    expect(addedServerCredentialOf({ ...TYPED, credentialKind: 'personSignIn' })).toEqual({ kind: 'personSignIn' });
  });
});
