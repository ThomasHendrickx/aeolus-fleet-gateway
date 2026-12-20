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
