import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import '../../../app/globals.css';
import { SignInScopesField } from './sign-in-scopes-field';

// Keeping scopes from a sign-in server's list: a press on a scope's row unticks it, and the form then sends only the scopes kept (oauth-fixed-clients Q3).

const CALENDAR_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const CALENDAR_EVENTS = 'https://www.googleapis.com/auth/calendar.events';

function sent(): string {
  const form = document.querySelector('form');
  const value = form === null ? null : new FormData(form).get('signInScopes');
  return typeof value === 'string' ? value : '';
}

describe('keeping scopes from the list', () => {
  it('unticks a scope pressed on its name, sends the rest, and says how many are kept', async () => {
    await render(
      <form>
        <SignInScopesField scopes={[CALENDAR_READ, CALENDAR_EVENTS]} kept={[CALENDAR_READ, CALENDAR_EVENTS]} provider="Google" isOfflineAccessAsked name="signInScopes" />
      </form>,
    );

    await page.getByText('calendar.readonly').click();

    await expect.element(page.getByText('1 of 2 kept.', { exact: false })).toBeVisible();
    expect(sent()).toBe(CALENDAR_EVENTS);
  });

  it('ticks it again in the list order', async () => {
    await render(
      <form>
        <SignInScopesField scopes={[CALENDAR_READ, CALENDAR_EVENTS]} kept={[CALENDAR_EVENTS]} provider="Google" isOfflineAccessAsked name="signInScopes" />
      </form>,
    );

    await page.getByText('calendar.readonly').click();

    await expect.element(page.getByText('2 of 2 kept.', { exact: false })).toBeVisible();
    expect(sent()).toBe(`${CALENDAR_READ} ${CALENDAR_EVENTS}`);
  });
});
