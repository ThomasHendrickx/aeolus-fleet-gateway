import { describe, expect, it } from 'vitest';

import { FLEET_ID } from '../../../test/support/fleet-fakes.js';
import { ATTIO_SIGN_IN, GOOGLE_CALENDAR_SIGN_IN, fakeAuthorizationServers, memoryClientSecretDrafts } from '../../../test/support/party-fakes.js';
import { err, ok } from '../shared/result.js';
import type { AuthorizationServers } from './ports.js';
import { createReadSignIn } from './read-sign-in.js';

// Next on the address step reads the server's sign-in before its client is chosen (oauth-fixed-clients Q7).

const GOOGLE_URL = 'https://calendarmcp.googleapis.com/mcp/v1';
const SUPPLIED = { source: 'fixed', clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: 'a-secret', tokenEndpointAuthMethod: 'client_secret_post' } as const;

const AT = new Date('2026-12-13T10:00:00.000Z');
let drafts = memoryClientSecretDrafts();

function reading(servers: AuthorizationServers, isServing = true) {
  drafts = memoryClientSecretDrafts();
  return createReadSignIn({ servers, servesOutsideParties: () => Promise.resolve(isServing), drafts, clock: { now: () => AT } });
}

describe("a person adding a server reads its sign-in first (Q7)", () => {
  it('answers what the sign-in offers, the fitting client suggested, keeping and registering nothing', async () => {
    const google = fakeAuthorizationServers(ok(GOOGLE_CALENDAR_SIGN_IN));

    await expect(reading(google.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL })).resolves.toEqual(ok({
      offer: { issuer: 'https://accounts.google.com', isAutomaticOffered: false, hasRegistrationEndpoint: false, suppliedMethods: ['client_secret_post', 'client_secret_basic'], isUrlOffered: false, isUrlDocumentOffered: false, fits: 'fixed', scopes: ['https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar.events'], isOfflineAccessAsked: true },
      clientRefusal: null,
      clientSecretDraftId: null,
    }));
    expect(google.registered).toEqual([]);
  });

  it('keeps a fitting supplied secret on the gateway as a draft for 30 minutes, answering only its id, never the secret (Q1)', async () => {
    const google = fakeAuthorizationServers(ok(GOOGLE_CALENDAR_SIGN_IN));

    const read = await reading(google.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL, client: SUPPLIED });

    expect(read).toMatchObject({ isOk: true, value: { clientRefusal: null, clientSecretDraftId: `draft-0-${SUPPLIED.clientId}` } });
    expect(JSON.stringify(read)).not.toContain('a-secret');
    expect([...drafts.held.values()]).toEqual([{ fleetId: FLEET_ID, url: GOOGLE_URL, clientId: SUPPLIED.clientId, clientSecret: 'a-secret', expiresAt: new Date('2026-12-13T10:30:00.000Z') }]);
  });

  it('keeps no draft for a supplied client that does not fit', async () => {
    const google = fakeAuthorizationServers(ok(GOOGLE_CALENDAR_SIGN_IN));

    await expect(reading(google.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL, client: { ...SUPPLIED, clientId: '' } })).resolves.toMatchObject({ isOk: true, value: { clientSecretDraftId: null } });
    expect(drafts.held.size).toBe(0);
  });

  it('keeps no draft for a public supplied client', async () => {
    const attio = fakeAuthorizationServers(ok(ATTIO_SIGN_IN));

    await expect(reading(attio.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL, client: { ...SUPPLIED, clientSecret: null, tokenEndpointAuthMethod: 'none' } })).resolves.toMatchObject({ isOk: true, value: { clientRefusal: null, clientSecretDraftId: null } });
  });

  it('answers why a chosen client does not fit, beside the offer, choosing no other', async () => {
    const google = fakeAuthorizationServers(ok(GOOGLE_CALENDAR_SIGN_IN));

    await expect(reading(google.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL, client: { ...SUPPLIED, clientSecret: null, tokenEndpointAuthMethod: 'none' } })).resolves.toMatchObject({
      isOk: true,
      value: { offer: { fits: 'fixed' }, clientRefusal: { kind: 'methodNotStated', stated: ['client_secret_post', 'client_secret_basic'] } },
    });
  });

  it('is refused when the server names no authorization server', async () => {
    const none = fakeAuthorizationServers(err({ kind: 'noAuthorizationServer', reason: 'no protected resource metadata' }));

    await expect(reading(none.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL })).resolves.toMatchObject({ isOk: false, error: { kind: 'NO_AUTHORIZATION_SERVER' } });
  });

  it('is refused while the server cannot be reached', async () => {
    const down = fakeAuthorizationServers(err({ kind: 'unreachable', reason: 'ECONNREFUSED' }));

    await expect(reading(down.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL })).resolves.toMatchObject({ isOk: false, error: { kind: 'SERVER_UNREACHABLE' } });
  });

  it('is refused naming the check when the issuer is not the one the server named', async () => {
    const mismatch = fakeAuthorizationServers(err({ kind: 'noServerMetadata', reason: 'its metadata states the issuer https://evil.example, not https://accounts.google.com/' }));

    await expect(reading(mismatch.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL })).resolves.toMatchObject({ isOk: false, error: { kind: 'SIGN_IN_CHECK_FAILED', message: 'The authorization server failed its check: its metadata states the issuer https://evil.example, not https://accounts.google.com/' } });
  });

  it('is refused naming PKCE S256 when the authorization server does not state it', async () => {
    const plain = fakeAuthorizationServers(ok({ ...ATTIO_SIGN_IN, codeChallengeMethods: ['plain'] }));

    await expect(reading(plain.servers)({ fleetId: FLEET_ID, url: GOOGLE_URL })).resolves.toMatchObject({ isOk: false, error: { kind: 'SIGN_IN_CHECK_FAILED', message: 'The authorization server https://app.attio.com does not state PKCE S256' } });
  });

  it("is refused while the fleet's outside parties are off (interop I-3)", async () => {
    const google = fakeAuthorizationServers(ok(GOOGLE_CALENDAR_SIGN_IN));

    await expect(reading(google.servers, false)({ fleetId: FLEET_ID, url: GOOGLE_URL })).resolves.toMatchObject({ isOk: false, error: { kind: 'OUTSIDE_PARTIES_OFF' } });
  });
});
