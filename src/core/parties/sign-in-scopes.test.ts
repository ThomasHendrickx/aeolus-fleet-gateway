import { describe, expect, it } from 'vitest';

import { ATTIO_SIGN_IN, GOOGLE_CALENDAR_SIGN_IN } from '../../../test/support/party-fakes.js';
import { ATTIO_CLIENT } from '../../../test/support/party-grant-fakes.js';
import { keptScopeOf, signInScopesOf, storedSignInScopesOf } from './sign-in-scopes.js';

const CALENDAR_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const CALENDAR_EVENTS = 'https://www.googleapis.com/auth/calendar.events';

describe("the server's list the person adding it keeps scopes from (decision 0067, oauth-fixed-clients Q3)", () => {
  it("lists the 401's scope with offline_access and openid when the authorization server lists them", () => {
    expect(signInScopesOf({ ...ATTIO_SIGN_IN, challengeScope: 'records:read' })).toEqual({ offered: ['records:read', 'offline_access', 'openid'], added: [] });
  });

  it('lists every scope the server names when its 401 named none', () => {
    expect(signInScopesOf({ ...ATTIO_SIGN_IN, resourceScopes: ['mcp', 'records'], serverScopes: ['mcp', 'records'] })).toEqual({ offered: ['mcp', 'records'], added: [] });
  });

  it("adds openid and email from the issuer's OpenID metadata beside the list, as Google's (Q5)", () => {
    expect(signInScopesOf(GOOGLE_CALENDAR_SIGN_IN)).toEqual({ offered: [CALENDAR_READ, CALENDAR_EVENTS], added: ['openid', 'email'] });
  });
});

describe('the scope a sign-in asks for, from the scopes kept', () => {
  const google = signInScopesOf(GOOGLE_CALENDAR_SIGN_IN);

  it('asks every scope listed when none were kept by choice', () => {
    expect(keptScopeOf(google, undefined)).toEqual({ isOk: true, value: `${CALENDAR_READ} ${CALENDAR_EVENTS} openid email` });
  });

  it("asks only the scopes kept, in the server's order, with those added beside the list", () => {
    expect(keptScopeOf(google, [CALENDAR_EVENTS])).toEqual({ isOk: true, value: `${CALENDAR_EVENTS} openid email` });
  });

  it('asks a scope kept twice once', () => {
    expect(keptScopeOf(google, [CALENDAR_EVENTS, CALENDAR_READ, CALENDAR_EVENTS])).toEqual({ isOk: true, value: `${CALENDAR_READ} ${CALENDAR_EVENTS} openid email` });
  });

  it('asks only those added when every scope listed was unticked', () => {
    expect(keptScopeOf(google, [])).toEqual({ isOk: true, value: 'openid email' });
  });

  it("refuses a scope outside the server's list: nothing outside it is asked for", () => {
    expect(keptScopeOf(google, [CALENDAR_READ, 'https://www.googleapis.com/auth/drive'])).toEqual({ isOk: false, error: { kind: 'notOffered', scope: 'https://www.googleapis.com/auth/drive' } });
  });

  it('refuses a scope only added beside the list, as the person keeps only from the list', () => {
    expect(keptScopeOf(google, ['openid'])).toEqual({ isOk: false, error: { kind: 'notOffered', scope: 'openid' } });
  });
});

describe("a party's stored scopes", () => {
  it('reads the list kept from, the scopes kept and those added beside the list from its client', () => {
    expect(storedSignInScopesOf({ ...ATTIO_CLIENT, offeredScopes: ['mcp', 'records', 'offline_access'], scope: 'mcp offline_access openid' })).toEqual({ offered: ['mcp', 'records', 'offline_access'], kept: ['mcp', 'offline_access'], added: ['openid'] });
  });
});
