import { describe, expect, it } from 'vitest';

import { keptScopesMessageOf } from './kept-scopes-message';

// What changing a sign-in server's scopes says once kept (oauth-fixed-clients Q3).

describe('the scopes kept, said once saved', () => {
  it('says how many of the list each next sign-in asks for, and offline access', () => {
    expect(keptScopesMessageOf({ offered: ['a', 'b', 'c'], kept: ['a', 'b'], issuer: 'https://accounts.google.com', isOfflineAccessAsked: true })).toBe('Saved: each next sign-in asks for 2 of 3 scopes and offline access.');
  });

  it('says one scope, and none', () => {
    expect([keptScopesMessageOf({ offered: ['a'], kept: ['a'], issuer: 'https://app.attio.com', isOfflineAccessAsked: false }), keptScopesMessageOf({ offered: ['a'], kept: [], issuer: 'https://app.attio.com', isOfflineAccessAsked: false })]).toEqual([
      'Saved: each next sign-in asks for 1 of 1 scope.',
      'Saved: each next sign-in asks for 0 of 1 scope.',
    ]);
  });
});
