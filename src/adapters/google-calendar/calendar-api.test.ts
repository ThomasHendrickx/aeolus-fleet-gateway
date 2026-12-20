import { expect, it } from 'vitest';

import { createCalendarApi } from './calendar-api.js';

it('reads cancelled changes with a saved sync token and returns the next position', async () => {
  const requests: string[] = [];
  const api = createCalendarApi((url) => {
    requests.push(url.href);
    return Promise.resolve(Response.json({
      accessRole: 'reader',
      items: [{ id: 'event-1', etag: '"version-2"', status: 'cancelled', summary: 'Private' }],
      nextSyncToken: 'next-position',
    }));
  });

  await expect(api.list({ calendarId: 'owner@example.test', accessToken: 'fixture', syncToken: 'old-position' })).resolves.toEqual({
    kind: 'page',
    canReadEvents: true,
    events: [{ id: 'event-1', etag: '"version-2"', status: 'cancelled' }],
    syncToken: 'next-position',
  });
  const url = new URL(requests[0] ?? '');
  expect(url.pathname).toBe('/calendar/v3/calendars/owner%40example.test/events');
  expect(url.searchParams.get('syncToken')).toBe('old-position');
  expect(url.searchParams.get('showDeleted')).toBe('true');
});

it('treats a gone incremental sync position as a missed window', async () => {
  const api = createCalendarApi(() => Promise.resolve(new Response(null, { status: 410 })));

  await expect(api.list({ calendarId: 'calendar', accessToken: 'fixture', syncToken: 'old' })).resolves.toEqual({ kind: 'invalidSyncToken' });
});

it('registers the preallocated channel and returns its provider binding', async () => {
  const api = createCalendarApi((url, init) => {
    expect(url.pathname).toBe('/calendar/v3/calendars/calendar/events/watch');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(JSON.parse(typeof init.body === 'string' ? init.body : '')).toEqual({
      id: 'channel',
      type: 'web_hook',
      address: 'https://gateway.example.test/webhooks/calendar',
      token: 'verification',
    });
    return Promise.resolve(Response.json({ id: 'channel', resourceId: 'provider-resource', resourceUri: 'https://www.googleapis.com/calendar/v3/calendars/calendar/events', expiration: '1900000000000' }));
  });

  await expect(api.watch({
    calendarId: 'calendar',
    accessToken: 'fixture',
    channelId: 'channel',
    callbackUrl: 'https://gateway.example.test/webhooks/calendar',
    verification: 'verification',
  })).resolves.toEqual({ kind: 'watching', resourceId: 'provider-resource', providerCalendarId: 'calendar', expiresAt: new Date(1900000000000) });
});

it('stops only the bound channel and provider resource', async () => {
  const api = createCalendarApi((url, init) => {
    expect(url.pathname).toBe('/calendar/v3/channels/stop');
    expect(JSON.parse(typeof init.body === 'string' ? init.body : '')).toEqual({ id: 'channel', resourceId: 'provider-resource' });
    return Promise.resolve(new Response(null, { status: 204 }));
  });

  await expect(api.stop({ accessToken: 'fixture', channelId: 'channel', resourceId: 'provider-resource' })).resolves.toEqual({ kind: 'stopped' });
});
