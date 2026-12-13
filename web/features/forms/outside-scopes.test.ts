import { describe, expect, it } from 'vitest';

import { outsideScopeListOf } from './outside-scopes';

// The outside scopes a sign-in server lists, as the person adding it reads them (oauth-fixed-clients Q3, after-client).

const GOOGLE_AUTH = 'https://www.googleapis.com/auth/';

describe("a sign-in server's scope list", () => {
  it('names each scope past the start they all share, said once, with what Google says it allows', () => {
    expect(outsideScopeListOf([`${GOOGLE_AUTH}calendar.readonly`, `${GOOGLE_AUTH}calendar.events`])).toEqual({
      start: GOOGLE_AUTH,
      scopes: [
        { scope: `${GOOGLE_AUTH}calendar.readonly`, name: 'calendar.readonly', description: 'See your calendars and events' },
        { scope: `${GOOGLE_AUTH}calendar.events`, name: 'calendar.events', description: 'Change events on all your calendars' },
      ],
    });
  });

  it('names scopes in full when they share no address, describing none it does not know', () => {
    expect(outsideScopeListOf(['mcp', 'offline_access'])).toEqual({ start: null, scopes: [{ scope: 'mcp', name: 'mcp', description: null }, { scope: 'offline_access', name: 'offline_access', description: null }] });
  });

  it('names scopes in full when one of them is no address under the shared start', () => {
    expect(outsideScopeListOf([`${GOOGLE_AUTH}drive.readonly`, 'openid'])).toMatchObject({ start: null, scopes: [{ name: `${GOOGLE_AUTH}drive.readonly`, description: 'See and download all your Google Drive files' }, { name: 'openid' }] });
  });

  it("describes no scope named as one of an object's own properties", () => {
    expect(outsideScopeListOf([`${GOOGLE_AUTH}__proto__`, `${GOOGLE_AUTH}toString`, `${GOOGLE_AUTH}constructor`]).scopes.map(({ description }) => description)).toEqual([null, null, null]);
  });

  it('lists nothing for a server that names no scopes', () => {
    expect(outsideScopeListOf([])).toEqual({ start: null, scopes: [] });
  });
});
