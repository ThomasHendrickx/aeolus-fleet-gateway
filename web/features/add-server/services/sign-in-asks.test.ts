import { describe, expect, it } from 'vitest';

import { signInAsksOf } from './sign-in-asks';

// What the approver's first sign-in asks them to allow, said on the sign-in step (oauth-fixed-clients Q3, Q4, after-sign-in).

describe("the approver's first sign-in", () => {
  it('asks the scopes kept on the server as added, and offline access where Google is asked, by the service its issuer names', () => {
    expect(signInAsksOf({ kept: ['a', 'b', 'c', 'd', 'e'], issuer: 'https://accounts.google.com', isOfflineAccessAsked: true })).toEqual({ provider: 'Google', scopeCount: 5, isOfflineAccessAsked: true });
  });

  it('names any other service by its host', () => {
    expect(signInAsksOf({ kept: ['mcp'], issuer: 'https://app.attio.com', isOfflineAccessAsked: false })).toEqual({ provider: 'app.attio.com', scopeCount: 1, isOfflineAccessAsked: false });
  });

  it('says nothing it asks where the server added has no sign-in scopes', () => {
    expect(signInAsksOf(null)).toBeNull();
  });
});
