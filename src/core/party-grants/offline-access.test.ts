import { describe, expect, it } from 'vitest';

import { isOfflineAccessAskedOf } from './offline-access.js';

describe('a lasting sign-in is asked by access type of Google only (oauth-fixed-clients Q4)', () => {
  it('asks the issuer https://accounts.google.com', () => {
    expect(isOfflineAccessAskedOf('https://accounts.google.com')).toBe(true);
  });

  it('asks it named with a lone trailing slash, as Q6 takes the issuer', () => {
    expect(isOfflineAccessAskedOf('https://accounts.google.com/')).toBe(true);
  });

  it.each([
    ['another issuer', 'https://app.attio.com'],
    ['a path under it', 'https://accounts.google.com/o'],
    ['a longer host', 'https://accounts.google.com.example.org'],
    ['plain http', 'http://accounts.google.com'],
    ['a port', 'https://accounts.google.com:443'],
  ])('does not ask %s', (_case, issuer) => {
    expect(isOfflineAccessAskedOf(issuer)).toBe(false);
  });
});
