import { describe, expect, it } from 'vitest';

import { createClientSecretSeals } from './client-secret-seals.js';
import { createPartySignInSeals } from './party-sign-in-seals.js';

const SECRET = 'a-gateway-secret-of-at-least-32-characters';
const SUPPLIED = { fleetId: 'flt_01m3tb1zgr5h2ffee12xnch8sv' as const, url: 'https://calendarmcp.googleapis.com/mcp/v1', clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-a-client-secret', expiresAt: new Date('2026-12-13T10:30:00.000Z') };

describe("a supplied client's secret, sealed for the browser to carry to adding the server (oauth-fixed-clients Q1)", () => {
  it('opens to the secret it seals, the secret unreadable on the way', () => {
    const seals = createClientSecretSeals(SECRET);
    const sealed = seals.seal(SUPPLIED);

    expect({ opened: seals.open(sealed), isSecretShown: sealed.includes(SUPPLIED.clientSecret) || Buffer.from(sealed, 'base64url').toString('latin1').includes(SUPPLIED.clientSecret) }).toEqual({ opened: SUPPLIED, isSecretShown: false });
  });

  it("opens none sealed under another gateway's secret, changed on the way, or sealed as a party sign-in's state", () => {
    const seals = createClientSecretSeals(SECRET);
    const sealed = seals.seal(SUPPLIED);
    const signIn = createPartySignInSeals(SECRET).seal({ fleetId: SUPPLIED.fleetId, party: 'google-calendar', accountId: 'acc', personShipId: 'shp_01m3tb1zgr5h2ffee12xnch8sw', verifier: 'v', expiresAt: SUPPLIED.expiresAt });
    const bytes = Buffer.from(sealed, 'base64url');
    bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 1, bytes.length - 1);

    expect([createClientSecretSeals('another-gateway-secret-of-32-characters').open(sealed), seals.open(bytes.toString('base64url')), seals.open(signIn)]).toEqual([undefined, undefined, undefined]);
  });
});
