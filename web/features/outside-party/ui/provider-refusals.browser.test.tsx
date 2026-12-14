import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import '../../../app/globals.css';
import { BrokenClientCard } from './broken-client-card';
import { OwnSignInCard } from './own-sign-in-card';

const ISSUER = 'https://accounts.google.com';
const CLIENT = {
  clientId: '1234567890-abc.apps.googleusercontent.com',
  redirectUri: 'https://gateway.example.org/outside-parties/sign-in/done',
  tokenEndpointAuthMethod: 'client_secret_post' as const,
  brokenAt: '2026-12-13T21:04:00.000Z',
  waiting: 3,
};
const CHANGE = '/outside-parties/google-calendar/change#oauth-client';
const PROPS = {
  fleetId: 'flt_01m3tb1zgr5h2ffee12xnch8sv',
  party: 'google-calendar',
  read: { kind: 'read', own: { state: 'notSignedIn' } } as const,
  now: new Date('2026-12-14T10:00:00.000Z'),
  issuer: ISSUER,
  address: 'https://calendarmcp.googleapis.com/mcp/v1',
  changeClientUrl: CHANGE,
  client: CLIENT,
};

describe('OAuth provider refusal screens', () => {
  for (const width of [375, 390, 1440, 1920]) {
    it(`displays refusal details and touch actions without overflow at ${width}px`, async () => {
      await page.viewport(width, 844);
      const screen = await render(<main className="p-4"><OwnSignInCard {...PROPS} outcome={{ kind: 'failed', serverError: 'invalid_client' }} /></main>);

      await expect.element(page.getByRole('heading', { name: 'Google refused the sign-in: invalid_client', exact: true })).toBeVisible();
      await expect.element(page.getByText(CLIENT.redirectUri, { exact: true })).toBeVisible();
      const change = page.getByRole('link', { name: 'Change the client' });
      await expect.element(change).toHaveAttribute('href', CHANGE);
      if (width <= 390) {
        expect(change.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        expect(page.getByRole('button', { name: 'Sign in again' }).element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
      expect(document.documentElement.scrollWidth).toBe(width);

      await screen.rerender(<main className="p-4"><OwnSignInCard {...PROPS} outcome={{ kind: 'cancelled', serverError: 'access_denied' }} /></main>);
      await expect.element(page.getByRole('heading', { name: 'You did not allow google-calendar at Google', exact: true })).toBeVisible();
      await expect.element(page.getByRole('link', { name: 'Change the client' })).not.toBeInTheDocument();
      expect(document.documentElement.scrollWidth).toBe(width);

      await screen.rerender(<main className="p-4"><BrokenClientCard client={CLIENT} issuer={ISSUER} changeClientUrl={CHANGE} /></main>);
      await expect.element(page.getByRole('heading', { name: 'The OAuth client stopped working', exact: true })).toBeVisible();
      await expect.element(page.getByText('3 people, waiting on the client')).toBeVisible();
      await expect.element(page.getByRole('link', { name: 'Change the client' })).toBeVisible();
      expect(document.documentElement.scrollWidth).toBe(width);
    });
  }
});
