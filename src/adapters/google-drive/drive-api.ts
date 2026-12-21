/** Read the metadata needed to match a Drive change without fetching file contents. */
import { z } from 'zod';

const API_URL = 'https://www.googleapis.com/drive/v3/';
// Leave time for durable reconciliation and delivery within a webhook request.
const REQUEST_TIMEOUT_MS = 15_000;
const token = z.string().min(1);
const file = z.object({
  parents: z.array(token).optional(),
  trashed: z.boolean().optional(),
  version: token.optional(),
});
const page = z.object({
  changes: z.array(z.object({
    fileId: token.optional(),
    time: token,
    removed: z.boolean().optional(),
    file: file.optional(),
  })).default([]),
  nextPageToken: token.optional(),
  newStartPageToken: token.optional(),
});

export function createDriveApi(fetchDrive: (url: URL, init: RequestInit) => Promise<Response> = globalThis.fetch) {
  function request(url: URL, { accessToken, body }: { accessToken: string; body?: object }): Promise<Response> {
    return fetchDrive(url, {
      headers: { authorization: `Bearer ${accessToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
  }

  return {
    async start(input: { accessToken: string }) {
      const url = new URL('changes/startPageToken', API_URL);
      url.searchParams.set('supportsAllDrives', 'true');
      try {
        const response = await request(url, input);
        if (!response.ok) return failure(response);
        const parsed = z.object({ startPageToken: token }).safeParse(await response.json());
        return parsed.success
          ? { kind: 'position', pageToken: parsed.data.startPageToken } as const
          : { kind: 'unavailable' } as const;
      } catch {
        return { kind: 'unavailable' } as const;
      }
    },
    async watch(input: { accessToken: string; pageToken: string; channelId: string; callbackUrl: string; verification: string }) {
      const url = new URL('changes/watch', API_URL);
      url.searchParams.set('pageToken', input.pageToken);
      url.searchParams.set('supportsAllDrives', 'true');
      url.searchParams.set('includeItemsFromAllDrives', 'true');
      try {
        if (new URL(input.callbackUrl).protocol !== 'https:') return { kind: 'refused' } as const;
        const response = await request(url, { accessToken: input.accessToken, body: {
          id: input.channelId, type: 'web_hook', address: input.callbackUrl, token: input.verification,
        } });
        if (!response.ok) return failure(response);
        const parsed = z.object({
          id: token,
          resourceId: token,
          expiration: z.string().regex(/^\d+$/u).transform(Number).pipe(z.number().int().positive().max(8_640_000_000_000_000)),
        }).safeParse(await response.json());
        if (!parsed.success || parsed.data.id !== input.channelId) return { kind: 'unavailable' } as const;
        return { kind: 'watching', resourceId: parsed.data.resourceId, expiresAt: new Date(parsed.data.expiration) } as const;
      } catch {
        return { kind: 'unavailable' } as const;
      }
    },
    async stop(input: { accessToken: string; channelId: string; resourceId: string }) {
      try {
        const response = await request(new URL('channels/stop', API_URL), {
          accessToken: input.accessToken, body: { id: input.channelId, resourceId: input.resourceId },
        });
        return response.ok || response.status === 404 ? { kind: 'stopped' } as const : failure(response);
      } catch {
        return { kind: 'unavailable' } as const;
      }
    },
    async list(input: { accessToken: string; pageToken: string }) {
      const url = new URL('changes', API_URL);
      url.searchParams.set('pageToken', input.pageToken);
      url.searchParams.set('includeRemoved', 'true');
      url.searchParams.set('supportsAllDrives', 'true');
      url.searchParams.set('includeItemsFromAllDrives', 'true');
      url.searchParams.set('fields', 'changes(fileId,time,removed,file(parents,trashed,version)),nextPageToken,newStartPageToken');
      try {
        const response = await request(url, input);
        if (response.status === 410) return { kind: 'invalidPageToken' } as const;
        if (!response.ok) return failure(response);
        const parsed = page.safeParse(await response.json());
        if (!parsed.success) return { kind: 'unavailable' } as const;
        const { changes, nextPageToken, newStartPageToken } = parsed.data;
        if ((nextPageToken === undefined) === (newStartPageToken === undefined)) return { kind: 'unavailable' } as const;
        const nextPosition = nextPageToken ?? newStartPageToken;
        if (nextPosition === undefined) return { kind: 'unavailable' } as const;
        return { kind: 'page', changes, nextPosition, isLastPage: nextPageToken === undefined } as const;
      } catch {
        return { kind: 'unavailable' } as const;
      }
    },
  };
}

function failure(response: Response) {
  return [401, 403, 404].includes(response.status)
    ? { kind: 'refused' } as const
    : { kind: 'unavailable' } as const;
}
