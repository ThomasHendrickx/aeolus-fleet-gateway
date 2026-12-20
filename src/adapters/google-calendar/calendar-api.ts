/** Google Calendar event pages contain only the fields needed for change references. */
import { z } from 'zod';

const API_URL = 'https://www.googleapis.com/calendar/v3/';
const REQUEST_TIMEOUT_MS = 15_000;

const eventSchema = z.object({
  id: z.string().min(1),
  etag: z.string().min(1).optional(),
  status: z.string().optional(),
  created: z.string().optional(),
  updated: z.string().optional(),
});

const eventPageSchema = z.object({
  accessRole: z.string(),
  items: z.array(eventSchema).default([]),
  nextPageToken: z.string().min(1).optional(),
  nextSyncToken: z.string().min(1).optional(),
});

const watchSchema = z.object({
  id: z.string(),
  resourceId: z.string().min(1),
  resourceUri: z.url(),
  expiration: z.string().regex(/^\d+$/u).transform(Number).pipe(z.number().int().positive().max(8_640_000_000_000_000)),
});

type RequestFailure = { kind: 'refused' } | { kind: 'unavailable' };
type WatchResult = { kind: 'watching'; resourceId: string; providerCalendarId: string; expiresAt: Date } | RequestFailure;
type StopResult = { kind: 'stopped' } | RequestFailure;

function eventsUrl(calendarId: string): URL | undefined {
  // A raw dot segment is normalized by URL before the request can be sent.
  if (calendarId === '' || calendarId === '.' || calendarId === '..') return undefined;
  return new URL(`calendars/${encodeURIComponent(calendarId)}/events`, API_URL);
}

type ListResult =
  | { kind: 'page'; canReadEvents: boolean; events: z.infer<typeof eventSchema>[]; pageToken?: string; syncToken?: string }
  | { kind: 'invalidSyncToken' }
  | RequestFailure;

export function createCalendarApi(fetchCalendar: (url: URL, init: RequestInit) => Promise<Response> = globalThis.fetch) {
  function request(url: URL, { accessToken, body }: { accessToken: string; body?: object }): Promise<Response> {
    return fetchCalendar(url, {
      headers: { authorization: `Bearer ${accessToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
  }

  return {
    async watch(input: { calendarId: string; accessToken: string; channelId: string; callbackUrl: string; verification: string }): Promise<WatchResult> {
      const url = eventsUrl(input.calendarId);
      if (url === undefined || !input.callbackUrl.startsWith('https://')) return { kind: 'refused' };
      url.pathname += '/watch';
      try {
        const response = await request(url, { accessToken: input.accessToken, body: {
          id: input.channelId, type: 'web_hook', address: input.callbackUrl, token: input.verification,
        } });
        if (!response.ok) return failureOf(response);
        const parsed = watchSchema.safeParse(await response.json());
        if (!parsed.success || parsed.data.id !== input.channelId) return { kind: 'unavailable' };
        const resource = new URL(parsed.data.resourceUri);
        const calendar = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/u.exec(resource.pathname)?.[1];
        if (resource.origin !== new URL(API_URL).origin || calendar === undefined) return { kind: 'unavailable' };
        return { kind: 'watching', resourceId: parsed.data.resourceId, providerCalendarId: decodeURIComponent(calendar), expiresAt: new Date(parsed.data.expiration) };
      } catch {
        return { kind: 'unavailable' };
      }
    },
    async stop(input: { accessToken: string; channelId: string; resourceId: string }): Promise<StopResult> {
      try {
        const response = await request(new URL('channels/stop', API_URL), { accessToken: input.accessToken, body: { id: input.channelId, resourceId: input.resourceId } });
        return response.ok || response.status === 404 ? { kind: 'stopped' } : failureOf(response);
      } catch {
        return { kind: 'unavailable' };
      }
    },
    async list(input: { calendarId: string; accessToken: string; syncToken?: string; pageToken?: string }): Promise<ListResult> {
      const url = eventsUrl(input.calendarId);
      if (url === undefined) return { kind: 'refused' };
      url.searchParams.set('showDeleted', 'true');
      url.searchParams.set('fields', 'accessRole,items(id,etag,status,created,updated),nextPageToken,nextSyncToken');
      if (input.syncToken !== undefined) url.searchParams.set('syncToken', input.syncToken);
      if (input.pageToken !== undefined) url.searchParams.set('pageToken', input.pageToken);
      try {
        const response = await request(url, input);
        if (response.status === 410 && input.syncToken !== undefined) return { kind: 'invalidSyncToken' };
        if (!response.ok) return failureOf(response);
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

function failureOf(response: Response): RequestFailure {
  if ([400, 401, 403, 404].includes(response.status)) return { kind: 'refused' };
  return { kind: 'unavailable' };
}
