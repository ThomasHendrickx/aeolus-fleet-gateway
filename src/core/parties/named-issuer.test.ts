import { describe, expect, it } from 'vitest';

import { isNamedIssuer } from './named-issuer.js';

// The issuer an outside server names, equal up to a lone trailing slash on a URL with no path (oauth-fixed-clients Q6).

describe('the issuer an outside server names (Q6)', () => {
  it.each([
    ['https://accounts.google.com', 'https://accounts.google.com'],
    ['https://accounts.google.com/', 'https://accounts.google.com'],
    ['https://accounts.google.com', 'https://accounts.google.com/'],
    ['https://login.example.com/tenant', 'https://login.example.com/tenant'],
  ])('takes %s named for the issuer %s', (named, issuer) => {
    expect(isNamedIssuer(named, issuer)).toBe(true);
  });

  it.each([
    ['a trailing slash on a path', 'https://login.example.com/tenant/', 'https://login.example.com/tenant'],
    ['a slash after a query', 'https://login.example.com?x/', 'https://login.example.com?x'],
    ['a slash after a fragment', 'https://login.example.com#x/', 'https://login.example.com#x'],
    ['a path that normalizes to the root', 'https://login.example.com/./', 'https://login.example.com/.'],
    ['a path that normalizes to the root, the other way', 'https://login.example.com/..', 'https://login.example.com/../'],
    ['another host', 'https://accounts.google.com/', 'https://accounts.google.co'],
    ['two slashes', 'https://accounts.google.com//', 'https://accounts.google.com'],
    ['another scheme', 'http://accounts.google.com/', 'https://accounts.google.com'],
  ])('refuses %s', (_difference, named, issuer) => {
    expect(isNamedIssuer(named, issuer)).toBe(false);
  });
});
