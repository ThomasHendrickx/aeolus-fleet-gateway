import { describe, expect, it } from 'vitest';

import { signInAsksOf } from './sign-in-asks';

// What the approver's first sign-in asks them to allow, said on the sign-in step (oauth-fixed-clients Q3, Q4, after-sign-in).

describe("the approver's first sign-in", () => {
  it('asks the scopes kept on the server as added, and offline access where Google is asked, by the service the client step named', () => {
    expect(signInAsksOf({ kept: ['a', 'b', 'c', 'd', 'e'], offered: ['a', 'b', 'c', 'd', 'e', 'f'], isOfflineAccessAsked: true }, 'https://accounts.google.com')).toEqual({ provider: 'Google', scopeCount: 5, isOfflineAccessAsked: true });
  });

  it('names any other service by its host', () => {
    expect(signInAsksOf({ kept: ['mcp'], offered: ['mcp'], isOfflineAccessAsked: false }, 'https://app.attio.com')).toEqual({ provider: 'app.attio.com', scopeCount: 1, isOfflineAccessAsked: false });
  });

  it('says nothing it asks where the server added has no sign-in scopes, or the client step was not read', () => {
    expect([signInAsksOf(null, 'https://accounts.google.com'), signInAsksOf({ kept: [], offered: [], isOfflineAccessAsked: false }, undefined)]).toEqual([null, null]);
  });
});
