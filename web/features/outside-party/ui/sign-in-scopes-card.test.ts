import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SignInScopesCard } from './sign-in-scopes-card';

// The scopes each person's sign-in asks for, on a sign-in server's page: changed there by a person allowed to add servers (decision 0067, oauth-fixed-clients Q3).

const FLEET = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const CALENDAR_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const CALENDAR_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const SCOPES = { offered: [CALENDAR_READ, CALENDAR_EVENTS], kept: [CALENDAR_EVENTS], issuer: 'https://accounts.google.com', isOfflineAccessAsked: true };

function card(canChange: boolean): string {
  return renderToStaticMarkup(createElement(SignInScopesCard, { fleetId: FLEET, party: 'google-calendar', scopes: SCOPES, canChange }));
}

function textOf(markup: string): string {
  return markup.replaceAll(/<script>.*?<\/script>/gs, '').replaceAll(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ').trim();
}

describe("a sign-in server's scopes on its page", () => {
  it('lets a person allowed to add servers change the scopes kept from the list, the kept ones ticked', () => {
    const markup = card(true);

    expect(textOf(markup)).toContain('Sign-in scopes What each person is asked to allow Google names 2 scopes.');
    expect([...markup.matchAll(/role="checkbox"[^>]*aria-checked="(true|false)"/g)].map(([, checked]) => checked)).toEqual(['false', 'true']);
    expect(markup).toContain(`name="keptScopes" value="${CALENDAR_EVENTS}"`);
    expect(markup).toContain('name="name" value="google-calendar"');
  });

  it('says a change applies from each next sign-in, a sign-in held keeping what it allowed', () => {
    expect(textOf(card(true))).toContain('A change asks each person from their next sign-in; a sign-in held now keeps what it allowed until then. Save scopes');
  });

  it('gives Save the touch height at phone width', () => {
    const save = [...card(true).matchAll(/<button[^>]*>/g)].map(([tag]) => tag).find((tag) => tag.includes('outside-party-sign-in-scopes-save')) ?? '';

    expect(save.includes('max-sm:h-(--size-control-touch)')).toBe(true);
  });

  it('shows anyone else the scopes kept and offline access, and who changes them', () => {
    const text = textOf(card(false));

    expect(text).toContain('Sign-in scopes Google asks each person to allow 1 of 2 scopes and offline access: calendar.events Changing them needs fleet:manage.');
    expect(card(false)).not.toContain('role="checkbox"');
  });
});
