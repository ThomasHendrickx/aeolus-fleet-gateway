import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { AddServerState, SignInOffer } from '../next-step';
import { AddressStep } from './address-step';
import { ClientStep } from './client-step';
import { OwnerStep } from './owner-step';
import { SignInStep } from './sign-in-step';

// Adding a server where each person signs in: the address, then its OAuth client chosen knowing what its sign-in offers (oauth-fixed-clients Q7), its owner, the approver's own sign-in (decision 0067).

const FLEET = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const GOOGLE_URL = 'https://calendarmcp.googleapis.com/mcp/v1';
const HOME_ASSISTANT_URL = 'https://home.example.org/api/mcp';
const CALLBACK = 'https://gateway.example.org/outside-parties/sign-in/done';
const URL_CLIENTS = 'https://gateway.example.org/outside-oauth/clients';
const GOOGLE_CLIENT_ID = '1234567890-abc.apps.googleusercontent.com';
const CALENDAR_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const CALENDAR_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const SIGN_IN_FIELDS = { url: GOOGLE_URL, credentialKind: 'personSignIn' };
const GOOGLE_OFFER: SignInOffer = { issuer: 'https://accounts.google.com', isAutomaticOffered: false, hasRegistrationEndpoint: false, suppliedMethods: ['client_secret_post', 'client_secret_basic'], isUrlOffered: false, isUrlDocumentOffered: false, fits: 'fixed', scopes: [CALENDAR_READ, CALENDAR_EVENTS], isOfflineAccessAsked: true };
const HOME_ASSISTANT_OFFER: SignInOffer = { issuer: 'https://home.example.org', isAutomaticOffered: false, hasRegistrationEndpoint: false, suppliedMethods: ['none'], isUrlOffered: true, isUrlDocumentOffered: false, fits: 'url', scopes: [], isOfflineAccessAsked: false };
const SUPPLIED_FIELDS = { ...SIGN_IN_FIELDS, signInClientSource: 'fixed', signInClientId: GOOGLE_CLIENT_ID, signInClientAuthMethod: 'client_secret_post', signInClientSecretDraft: 'a-draft-id' };
const OWNER: Extract<AddServerState, { step: 'owner' }> = {
  step: 'owner',
  fields: SUPPLIED_FIELDS,
  tools: null,
  owners: [{ shipId: 'shp_01m3tb1zgr5h2ffee12xnch8sw', name: 'thomas' }],
  requestId: 'a-request',
  offer: GOOGLE_OFFER,
};
const ignored = () => undefined;

/** A step's text as a person reads it: React's form script, its tags and its escapes gone. */
function textOf(markup: string): string {
  return markup.replaceAll(/<script>.*?<\/script>/gs, '').replaceAll(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ').trim();
}

/** The radio input of a client choice, as the browser gets it. */
function radioOf(markup: string, source: string): string {
  return [...markup.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map(([tag]) => tag).find((tag) => tag.includes(`value="${source}"`)) ?? '';
}

function addressStep(fields: Record<string, string>, refusal?: { title: string; description?: string }): string {
  return renderToStaticMarkup(createElement(AddressStep, { state: { fields, ...(refusal === undefined ? {} : { refusal: refusal.title, refusalDescription: refusal.description }) }, action: ignored, fleetId: FLEET }));
}

function clientStep(state: Partial<Extract<AddServerState, { step: 'client' }>> = {}): string {
  return renderToStaticMarkup(createElement(ClientStep, { state: { step: 'client', fields: SIGN_IN_FIELDS, offer: GOOGLE_OFFER, id: 'a-read', ...state }, action: ignored, onBack: ignored, fleetId: FLEET, redirectUri: CALLBACK, urlClientsUrl: URL_CLIENTS }));
}

function ownerStep(state: Partial<Extract<AddServerState, { step: 'owner' }>> = {}, refusal?: string): string {
  const fields = { ...OWNER.fields, ...state.fields };
  const refused = refusal === undefined ? { kind: 'idle' as const } : { kind: 'refused' as const, requestId: OWNER.requestId, fields: { ...fields, name: 'google-calendar' }, message: refusal };
  return renderToStaticMarkup(createElement(OwnerStep, { state: { ...OWNER, ...state, fields }, refused, action: ignored, onBack: ignored, fleetId: FLEET, canSwitchTools: true }));
}

describe('the address of a server where each person signs in (after-address)', () => {
  it('offers Each person signs in beside the credentials the vault keeps', () => {
    expect([...addressStep({}).matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(([, kind, label]) => `${kind ?? ''}: ${label ?? ''}`)).toEqual([
      'none: No credential',
      'bearer: Bearer token',
      'clientCredentials: OAuth client credentials',
      'personSignIn: Each person signs in',
    ]);
  });

  it('numbers its steps Address, Client, Owner, Sign in, and says Next reads the sign-in first, choosing no client yet', () => {
    const markup = addressStep(SIGN_IN_FIELDS);

    expect(textOf(markup)).toContain('1 Address 2 Client 3 Owner 4 Sign in');
    expect(textOf(markup)).toContain("Each person signs in for themselves. A ship calls under its owner's sign-in. Next reads what the server's sign-in offers, so you choose its OAuth client knowing what fits. Nothing is added yet.");
    expect(textOf(markup)).toMatch(/ Next$/);
    expect(markup).not.toContain('name="signInClientSource"');
  });

  it('keeps the steps Address, Check, Owner and the check for any other credential', () => {
    const text = textOf(addressStep({ url: GOOGLE_URL, credentialKind: 'bearer' }));

    expect(text).toContain('1 Address 2 Check 3 Owner');
    expect(text).toMatch(/ Check the server$/);
  });

  it('says no sign-in was found, why, and that nothing was added, keeping the address (after-unreachable)', () => {
    const markup = addressStep(SIGN_IN_FIELDS, { title: 'No sign-in found at https://calendarmcp.googleapis.com', description: 'The server named no authorization server, or its metadata did not answer. Check the address; nothing was added.' });

    expect(markup).toContain('role="alert"');
    expect(textOf(markup)).toContain('No sign-in found at https://calendarmcp.googleapis.com The server named no authorization server, or its metadata did not answer. Check the address; nothing was added.');
    expect(textOf(markup)).not.toContain('Next reads');
    expect(markup).toContain(`value="${GOOGLE_URL}"`);
  });
});

describe("the client step: what the server's sign-in offers (after-client, Q7)", () => {
  it("says what Google offers: no automatic registration, a client created in Google Cloud by form secret or Basic, no URL client", () => {
    expect(textOf(clientStep())).toContain('What accounts.google.com offers Automatic registration Not offered A client you create in Google Cloud: id and secret, Form secret or Basic Offered A URL as client id Not stated');
  });

  it('says what Home Assistant offers: no automatic registration, a URL as client id (after-home-assistant)', () => {
    const text = textOf(clientStep({ fields: { ...SIGN_IN_FIELDS, url: HOME_ASSISTANT_URL }, offer: HOME_ASSISTANT_OFFER }));

    expect(text).toContain('What home.example.org offers Automatic registration Not offered A URL as client id, public, no secret Offered OAuth client');
  });

  it('offers the three clients, automatic registration not where it is not offered, suggests the fitting one and chooses none for the person (0074)', () => {
    const markup = clientStep();

    expect(textOf(markup)).toContain('OAuth client Automatic registration Not offered by this server: it has no registration endpoint. Supplied client Fits this server A client you create at the service, with its id and secret. Gateway URL The gateway makes a URL that is this server\'s client id. No secret.');
    expect(['automatic', 'fixed', 'url'].map((source) => ({ source, isNamed: radioOf(markup, source).includes('name="signInClientSource"'), isDisabled: radioOf(markup, source).includes('disabled=""'), isChecked: radioOf(markup, source).includes('checked=""') }))).toEqual([
      { source: 'automatic', isNamed: true, isDisabled: true, isChecked: false },
      { source: 'fixed', isNamed: true, isDisabled: false, isChecked: false },
      { source: 'url', isNamed: true, isDisabled: false, isChecked: false },
    ]);
    expect(markup).not.toContain('name="signInClientId"');
  });

  it('says automatic registration is not offered because the server cannot register a form secret client, where it has a registration endpoint', () => {
    expect(textOf(clientStep({ offer: { ...GOOGLE_OFFER, hasRegistrationEndpoint: true } }))).toContain('Automatic registration Not offered by this server: it cannot register a client with a form secret.');
  });

  it('suggests the gateway URL for Home Assistant', () => {
    expect(textOf(clientStep({ offer: HOME_ASSISTANT_OFFER }))).toContain("Gateway URL Fits this server The gateway makes a URL that is this server's client id. No secret.");
  });

  it('shows the callback URL to copy, and the client id, authentication and secret to enter, once Supplied client is chosen', () => {
    const markup = clientStep({ fields: { ...SIGN_IN_FIELDS, signInClientSource: 'fixed' } });
    const text = textOf(markup);

    expect(radioOf(markup, 'fixed')).toContain('checked=""');
    expect(text).toContain(`1. In Google Cloud, create an OAuth client of type Web application and add this exact URL as an authorized redirect URI: ${CALLBACK} Copy`);
    expect(text).toContain('2. Enter what Google shows you: Client id');
    expect(markup).toContain('placeholder="xxxxxxxxxx.apps.googleusercontent.com"');
    expect(markup).toContain('<option value="client_secret_post" selected="">Form secret</option>');
    expect(text).toContain('Client secret Kept on the gateway. Never shown again, never sent to a ship.');
    expect(markup).toContain('data-testid="add-server-callback-copy"');
  });

  describe('Gateway URL chosen for Home Assistant (after-home-assistant, Q2)', () => {
    const chosen = () => clientStep({ fields: { ...SIGN_IN_FIELDS, url: HOME_ASSISTANT_URL, signInClientSource: 'url' }, offer: HOME_ASSISTANT_OFFER });

    it('shows the client id the gateway makes, its last part made on adding, and the callback the service finds there', () => {
      expect(textOf(chosen())).toContain(`The client id the gateway makes for this server ${URL_CLIENTS}/… Its last part is made when you add the server. home.example.org reads it and finds the callback ${CALLBACK} there. No secret and nothing to register.`);
    });

    it('asks no URL mode, id or secret: one URL answers both ways a service reads it', () => {
      const markup = chosen();

      expect(markup).not.toContain('<select');
      expect(markup).not.toContain('name="signInClientId"');
      expect(markup).not.toContain('name="signInClientSecret"');
    });

    it('says each person is asked for what a server naming no scopes names, promising no lasting sign-in it may not give, then Next', () => {
      expect(textOf(chosen())).toMatch(/there\. No secret and nothing to register\. Each person is asked for what home\.example\.org names\. If it gives no lasting sign-in, they sign in again when theirs ends\. Next Back to the address$/);
    });
  });

  it('goes on with Next, or back to the address, carrying the address and the credential kind', () => {
    const markup = clientStep();

    expect(textOf(markup)).toContain('1 Address 2 Client 3 Owner 4 Sign in');
    expect(textOf(markup)).toMatch(/Next Back to the address$/);
    expect(markup).toContain(`name="url" value="${GOOGLE_URL}"`);
    expect(markup).toContain('name="credentialKind" value="personSignIn"');
    expect(markup).toContain('name="step" value="client"');
  });
});

describe('the client step at phone width', () => {
  it('gives Next and Back the touch height, growing across the row', () => {
    const markup = clientStep();
    const buttons = [...markup.matchAll(/<button[^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes('add-server-client-next') || tag.includes('add-server-client-back'));

    expect(buttons.map((tag) => tag.includes('max-sm:h-(--size-control-touch)') && tag.includes('max-sm:flex-1'))).toEqual([true, true]);
  });
});

describe('the client step refuses a client that does not fit, in place (after-client-refused)', () => {
  const refused = () => clientStep({ fields: { ...SIGN_IN_FIELDS, signInClientSource: 'fixed', signInClientId: GOOGLE_CLIENT_ID, signInClientAuthMethod: 'none' }, refusal: { kind: 'methodNotStated', stated: ['client_secret_post', 'client_secret_basic'] } });

  it('says why and what to do', () => {
    expect(refused()).toContain('role="alert"');
    expect(textOf(refused())).toContain('Google does not accept Public (no secret) for this client accounts.google.com states Form secret or Basic only. Choose one and enter the secret.');
  });

  it('shows the redirect URI to register with Copy, not the steps to create the client again', () => {
    const text = textOf(refused());

    expect(text).toContain(`Redirect URI to register at Google ${CALLBACK} Copy Client id`);
    expect(text).not.toContain('In Google Cloud, create');
    expect(text).not.toContain('Enter what Google shows you');
  });

  it('marks the field, keeping what was entered', () => {
    expect(textOf(refused())).toContain('Not stated by the server: choose Form secret or Basic');
    expect(refused()).toMatch(/aria-invalid="true"[^>]*data-testid="sign-in-client-authentication"/);
    expect(refused()).toContain(`value="${GOOGLE_CLIENT_ID}"`);
    expect(refused()).toContain('<option value="none" selected="">Public (no secret)</option>');
  });
});

describe('the owner step after the client (after-owner)', () => {
  it('sums up the address and the supplied client, and goes back to the client', () => {
    const text = textOf(ownerStep());

    expect(text).toContain('1 Address 2 Client 3 Owner 4 Sign in');
    expect(text).toContain(`Its owner Address ${GOOGLE_URL} OAuth client Supplied: ${GOOGLE_CLIENT_ID}`);
    expect(text).toContain('Add calendarmcp');
    expect(text).toMatch(/Back to the client$/);
  });

  it.each([
    [{ signInClientSource: 'url' }, 'OAuth client Gateway URL'],
    [{ signInClientSource: 'automatic' }, 'OAuth client Automatic registration'],
  ])('names a %j client', (fields, summary) => {
    expect(textOf(ownerStep({ fields: { ...SIGN_IN_FIELDS, ...fields } }))).toContain(summary);
  });

  it('carries the client through to adding the server', () => {
    const markup = ownerStep();

    expect(markup).toContain('name="signInClientSource" value="fixed"');
    expect(markup).toContain(`name="signInClientId" value="${GOOGLE_CLIENT_ID}"`);
    expect(markup).toContain('name="signInClientAuthMethod" value="client_secret_post"');
    expect(markup).toContain('name="signInClientSecretDraft" value="a-draft-id"');
    expect(markup).not.toContain('name="signInClientSecret"');
    expect(markup).not.toContain('data-testid="add-server-tools"');
  });

  it("says adding's refusal in place", () => {
    const markup = ownerStep({}, 'The authorization server https://accounts.google.com does not state PKCE S256');

    expect(markup).toContain('role="alert"');
    expect(textOf(markup)).toContain('The authorization server https://accounts.google.com does not state PKCE S256');
  });
});

describe('the sign-in step (after-sign-in)', () => {
  it("says the server is added, with the approver's own sign-in next, or later on its page", () => {
    const markup = renderToStaticMarkup(createElement(SignInStep, { fleetId: FLEET, name: 'google-calendar', asks: null }));

    expect(textOf(markup)).toBe('1 Address 2 Client 3 Owner 4 Sign in google-calendar is added. Sign in to google-calendar for yourself. Its tools show after the first sign-in. Sign in to google-calendar Later');
    expect(markup).toContain(`href="/outside-parties/google-calendar?fleet=${FLEET}"`);
  });
});

describe('the scopes each person is asked to allow, on the client step (after-client, Q3, Q4)', () => {
  it("lists the server's scopes past their shared start, with what each allows, every one kept at first", () => {
    const markup = clientStep();

    expect(textOf(markup)).toContain("What each person is asked to allow Google names 2 scopes. Keep only what your fleet's ships need. Each person sees these on Google's own screen and can allow fewer. calendar.readonly See your calendars and events calendar.events Change events on all your calendars");
    expect([...markup.matchAll(/role="checkbox"[^>]*aria-checked="(true|false)"/g)].map(([, checked]) => checked)).toEqual(['true', 'true']);
  });

  it('says how many are kept, where the scopes start, and that Google is asked for offline access, so a sign-in lasts', () => {
    expect(textOf(clientStep())).toContain('2 of 2 kept. Scopes start with https://www.googleapis.com/auth/. Lasting sign-in: the gateway also asks Google for offline access, so a sign-in refreshes past the first hour.');
  });

  it('sends the scopes kept with Next', () => {
    expect(clientStep()).toContain(`name="signInScopes" value="${CALENDAR_READ} ${CALENDAR_EVENTS}"`);
  });

  it('keeps the scopes kept before, coming back to the client', () => {
    const markup = clientStep({ fields: { ...SIGN_IN_FIELDS, signInScopes: CALENDAR_EVENTS } });

    expect([...markup.matchAll(/role="checkbox"[^>]*aria-checked="(true|false)"/g)].map(([, checked]) => checked)).toEqual(['false', 'true']);
    expect(textOf(markup)).toContain('1 of 2 kept.');
    expect(markup).toContain(`name="signInScopes" value="${CALENDAR_EVENTS}"`);
  });

  it('lists nothing to keep for a server that names no scopes', () => {
    const markup = clientStep({ fields: { ...SIGN_IN_FIELDS, url: HOME_ASSISTANT_URL }, offer: HOME_ASSISTANT_OFFER });

    expect(textOf(markup)).not.toContain('What each person is asked to allow');
    expect(markup).not.toContain('name="signInScopes"');
  });

  it('lists the scopes in one column at phone width, more as the window grows', () => {
    const list = [...clientStep().matchAll(/<div[^>]*>/g)].map(([tag]) => tag).find((tag) => tag.includes('data-testid="sign-in-scopes-list"')) ?? '';

    expect([list.includes('grid-cols-[repeat(auto-fill,minmax(250px,1fr))]'), list.includes('max-sm:grid-cols-1')]).toEqual([true, true]);
  });
});

describe('the scopes on the owner step (after-owner)', () => {
  it('sums up how many scopes of the list each person is asked for, and offline access', () => {
    expect(textOf(ownerStep({ fields: { ...SUPPLIED_FIELDS, signInScopes: CALENDAR_EVENTS } }))).toContain(`OAuth client Supplied: ${GOOGLE_CLIENT_ID} Asks for 1 of 2 scopes, offline access`);
  });

  it('carries the scopes kept through to adding the server', () => {
    expect(ownerStep({ fields: { ...SUPPLIED_FIELDS, signInScopes: CALENDAR_EVENTS } })).toContain(`name="signInScopes" value="${CALENDAR_EVENTS}"`);
  });
});

describe('what the sign-in asks for, on the sign-in step (after-sign-in, Q4)', () => {
  const signInStep = (asks: Parameters<typeof SignInStep>[0]['asks']) => renderToStaticMarkup(createElement(SignInStep, { fleetId: FLEET, name: 'google-calendar', asks }));

  it('says what Google asks the approver to allow: the scopes kept and offline access', () => {
    expect(textOf(signInStep({ provider: 'Google', scopeCount: 5, isOfflineAccessAsked: true }))).toContain('Sign in to google-calendar for yourself. Google asks you to allow 5 scopes and offline access. Its tools show after the first sign-in.');
  });

  it('says one scope, without offline access where it is not asked', () => {
    expect(textOf(signInStep({ provider: 'app.attio.com', scopeCount: 1, isOfflineAccessAsked: false }))).toContain('app.attio.com asks you to allow 1 scope. Its tools show');
  });

  it('gives Sign in and Later the touch height at phone width, growing across the row', () => {
    const markup = signInStep(null);
    const actions = [...markup.matchAll(/<(?:button|a)[^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes('add-server-sign-in-start') || tag.includes('add-server-sign-in-later'));

    expect(actions.map((tag) => tag.includes('max-sm:h-(--size-control-touch)') && tag.includes('max-sm:flex-1'))).toEqual([true, true]);
  });
});

describe('offline access said where the server names no scopes (Q4)', () => {
  const offer = { ...GOOGLE_OFFER, scopes: [] };

  it('says on the client step that Google is asked for offline access', () => {
    expect(textOf(clientStep({ offer }))).toContain('Lasting sign-in: the gateway also asks Google for offline access, so a sign-in refreshes past the first hour.');
  });

  it('sums up offline access on the owner step', () => {
    expect(textOf(ownerStep({ offer }))).toContain(`OAuth client Supplied: ${GOOGLE_CLIENT_ID} Asks for offline access`);
  });

  it('says nothing of it for a server not asked', () => {
    const notAsked = { ...HOME_ASSISTANT_OFFER };

    expect([textOf(clientStep({ offer: notAsked })), textOf(ownerStep({ offer: notAsked }))].some((text) => text.includes('offline access') || text.includes('Asks for'))).toBe(false);
  });
});
