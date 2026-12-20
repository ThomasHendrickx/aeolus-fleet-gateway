/** Google Calendar event pages contain only the fields needed for change references. */
import { z } from 'zod';

const API_URL = 'https://www.googleapis.com/calendar/v3/';
const REQUEST_TIMEOUT_MS = 15_000;

const eventSchema = z.object({
  id: z.string().min(1),
  etag: z.string().min(1).optional(),
  status: z.string().optional(),
});

const eventPageSchema = z.object({
  accessRole: z.string(),
  items: z.array(eventSchema).default([]),
  nextPageToken: z.string().min(1).optional(),
  nextSyncToken: z.string().min(1).optional(),
});

type ListResult =
  | { kind: 'page'; canReadEvents: boolean; events: z.infer<typeof eventSchema>[]; pageToken?: string; syncToken?: string }
  | { kind: 'invalidSyncToken' }
  | { kind: 'refused' }
  | { kind: 'unavailable' };

export function createCalendarApi(fetchCalendar: (url: URL, init: RequestInit) => Promise<Response> = globalThis.fetch) {
  return {
    async list(input: { calendarId: string; accessToken: string; syncToken?: string; pageToken?: string }): Promise<ListResult> {
      // A raw dot segment is normalized by URL before the request can be sent.
      if (input.calendarId === '' || input.calendarId === '.' || input.calendarId === '..') {
        return { kind: 'refused' };
      }
      const url = new URL(`calendars/${encodeURIComponent(input.calendarId)}/events`, API_URL);
      url.searchParams.set('showDeleted', 'true');
      url.searchParams.set('fields', 'accessRole,items(id,etag,status),nextPageToken,nextSyncToken');
      if (input.syncToken !== undefined) url.searchParams.set('syncToken', input.syncToken);
      if (input.pageToken !== undefined) url.searchParams.set('pageToken', input.pageToken);
      try {
        const response = await fetchCalendar(url, {
          headers: { authorization: `Bearer ${input.accessToken}` },
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.status === 410 && input.syncToken !== undefined) return { kind: 'invalidSyncToken' };
        if (response.status === 401 || response.status === 403 || response.status === 404) return { kind: 'refused' };
        if (!response.ok) return { kind: 'unavailable' };
        const parsed = eventPageSchema.safeParse(await response.json());
        if (!parsed.success) return { kind: 'unavailable' };
        const { accessRole, items, nextPageToken, nextSyncToken } = parsed.data;
        if ((nextPageToken === undefined) === (nextSyncToken === undefined)) return { kind: 'unavailable' };
        return {
          kind: 'page',
          canReadEvents: ['reader', 'writer', 'owner'].includes(accessRole),
          events: items,
          ...(nextPageToken === undefined ? {} : { pageToken: nextPageToken }),
          ...(nextSyncToken === undefined ? {} : { syncToken: nextSyncToken }),
        };
      } catch {
        return { kind: 'unavailable' };
      }
    },
  };
}
