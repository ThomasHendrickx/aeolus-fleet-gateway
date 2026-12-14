import { describe, expect, it } from 'vitest';

import { ATTIO_SIGN_IN, GOOGLE_CALENDAR_SIGN_IN } from '../../../test/support/party-fakes.js';
import { checkClientChoice, signInOfferOf } from './sign-in-offer.js';

// What a server's sign-in offers, and the client choice checked against it (oauth-fixed-clients Q7, decision 0074).

/** Home Assistant as the design expects it: no registration, a public client only, a URL as its client id. */
const HOME_ASSISTANT_SIGN_IN = { ...ATTIO_SIGN_IN, issuer: 'https://home.example.org', registrationEndpoint: null, tokenEndpointAuthMethods: ['none'], serverScopes: [], openIdScopes: [] };

describe('what a sign-in offers (Q7)', () => {
  it('offers automatic registration, a supplied client by every stated method and a URL client, fitting automatic, for a server with dynamic registration', () => {
    expect(signInOfferOf(ATTIO_SIGN_IN)).toEqual({
      issuer: 'https://app.attio.com',
      isAutomaticOffered: true,
      hasRegistrationEndpoint: true,
      suppliedMethods: ['none', 'client_secret_post', 'client_secret_basic'],
      isUrlOffered: true,
      isUrlDocumentOffered: false,
      fits: 'automatic',
      scopes: ['mcp', 'offline_access', 'openid'],
      isOfflineAccessAsked: false,
    });
  });

  it("offers Google's no automatic registration, a supplied client by form secret or Basic, no URL client, fitting the supplied client", () => {
    expect(signInOfferOf(GOOGLE_CALENDAR_SIGN_IN)).toEqual({
      issuer: 'https://accounts.google.com',
      isAutomaticOffered: false,
      hasRegistrationEndpoint: false,
      suppliedMethods: ['client_secret_post', 'client_secret_basic'],
      isUrlOffered: false,
      isUrlDocumentOffered: false,
      fits: 'fixed',
      scopes: ['https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar.events'],
      isOfflineAccessAsked: true,
    });
  });

  it('fits a URL client to a server with no registration that states only a public client, as Home Assistant', () => {
    expect(signInOfferOf(HOME_ASSISTANT_SIGN_IN)).toMatchObject({ isAutomaticOffered: false, isUrlOffered: true, fits: 'url' });
  });

  it('fits a URL client to a server with no registration that states client metadata documents', () => {
    expect(signInOfferOf({ ...HOME_ASSISTANT_SIGN_IN, tokenEndpointAuthMethods: ['none', 'client_secret_basic'], isClientIdMetadataDocumentSupported: true })).toMatchObject({ isUrlDocumentOffered: true, fits: 'url' });
  });

  it('does not offer automatic registration when the server cannot register a form secret client', () => {
    expect(signInOfferOf({ ...ATTIO_SIGN_IN, tokenEndpointAuthMethods: ['none', 'client_secret_basic'] })).toMatchObject({ isAutomaticOffered: false, hasRegistrationEndpoint: true, fits: 'fixed' });
  });
});

describe('a client choice checked against the sign-in (Q7, decision 0074)', () => {
  it('takes automatic registration where it is offered', () => {
    expect(checkClientChoice(ATTIO_SIGN_IN, { source: 'automatic' })).toEqual({ isOk: true, value: undefined });
  });

  it('refuses automatic registration where the server has no registration endpoint', () => {
    expect(checkClientChoice(GOOGLE_CALENDAR_SIGN_IN, { source: 'automatic' })).toEqual({ isOk: false, error: { kind: 'noDynamicRegistration' } });
  });

  it('refuses a Google client id outside the Web application format', () => {
    expect(checkClientChoice(GOOGLE_CALENDAR_SIGN_IN, { source: 'fixed', clientId: 'unrelated-id', clientSecret: 'a-secret', tokenEndpointAuthMethod: 'client_secret_post' })).toEqual({ isOk: false, error: { kind: 'invalidGoogleClientId' } });
  });

  it('refuses automatic registration where the server cannot register a form secret client', () => {
    expect(checkClientChoice({ ...ATTIO_SIGN_IN, tokenEndpointAuthMethods: ['client_secret_basic'] }, { source: 'automatic' })).toEqual({ isOk: false, error: { kind: 'noFormSecretRegistration' } });
  });

  it.each(['client_secret_post', 'client_secret_basic'] as const)('takes a supplied client with an id and a secret by the stated %s', (method) => {
    expect(checkClientChoice(GOOGLE_CALENDAR_SIGN_IN, { source: 'fixed', clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: 'a-secret', tokenEndpointAuthMethod: method })).toEqual({ isOk: true, value: undefined });
  });

  it("refuses a supplied public client Google does not state, naming the methods it states", () => {
    expect(checkClientChoice(GOOGLE_CALENDAR_SIGN_IN, { source: 'fixed', clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: null, tokenEndpointAuthMethod: 'none' })).toEqual({ isOk: false, error: { kind: 'methodNotStated', stated: ['client_secret_post', 'client_secret_basic'] } });
  });

  it.each(['', '  '])('refuses a supplied client without an id (%j)', (clientId) => {
    expect(checkClientChoice(GOOGLE_CALENDAR_SIGN_IN, { source: 'fixed', clientId, clientSecret: 'a-secret', tokenEndpointAuthMethod: 'client_secret_post' })).toEqual({ isOk: false, error: { kind: 'noClientId' } });
  });

  it.each([null, ''])('refuses a supplied confidential client without a secret (%j)', (clientSecret) => {
    expect(checkClientChoice(GOOGLE_CALENDAR_SIGN_IN, { source: 'fixed', clientId: 'a-client', clientSecret, tokenEndpointAuthMethod: 'client_secret_basic' })).toEqual({ isOk: false, error: { kind: 'noClientSecret' } });
  });

  it('refuses a supplied public client with a secret', () => {
    expect(checkClientChoice(ATTIO_SIGN_IN, { source: 'fixed', clientId: 'a-client', clientSecret: 'unexpected', tokenEndpointAuthMethod: 'none' })).toEqual({ isOk: false, error: { kind: 'secretForPublicClient' } });
  });

  it('takes a URL client where the server states a public client', () => {
    expect(checkClientChoice(HOME_ASSISTANT_SIGN_IN, { source: 'url' })).toEqual({ isOk: true, value: undefined });
  });

  it('refuses a URL client where the server states no public client', () => {
    expect(checkClientChoice(GOOGLE_CALENDAR_SIGN_IN, { source: 'url' })).toEqual({ isOk: false, error: { kind: 'urlNotStated' } });
  });
});
