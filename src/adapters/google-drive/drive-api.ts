/** Read the metadata needed to match a Drive change without fetching file contents. */
import { z } from 'zod';

const API_URL = 'https://www.googleapis.com/drive/v3/';
// Leave time for durable reconciliation and delivery within a webhook request.
const REQUEST_TIMEOUT_MS = 15_000;
const RATE_LIMIT_REASONS = new Set(['userRateLimitExceeded', 'rateLimitExceeded']);
const REFUSAL_REASONS = new Set(['forbidden', 'insufficientPermissions', 'insufficientFilePermissions', 'appNotAuthorizedToFile', 'domainPolicy']);
const googleError = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })) }) });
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

export function createDriveApi(fetchDrive: (url: URL, init: RequestInit) => Promise<Response> = globalThis.fetch, now: () => number = Date.now) {
  let retryAt = 0;
  function request(url: URL, { accessToken, body }: { accessToken: string; body?: object }): Promise<Response> {
    if (now() < retryAt) return Promise.resolve(new Response(null, { status: 503 }));
    return fetchDrive(url, {
      headers: { authorization: `Bearer ${accessToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
  }

  async function failure(response: Response) {
    if (response.status === 401 || response.status === 404) return { kind: 'refused' } as const;
    const parsed = response.status === 403 ? googleError.safeParse(await response.json().catch(() => undefined)) : undefined;
    const reasons = parsed?.success === true ? parsed.data.error.errors.map(({ reason }) => reason) : [];
    if (!reasons.some((reason) => RATE_LIMIT_REASONS.has(reason)) && reasons.some((reason) => REFUSAL_REASONS.has(reason))) {
      return { kind: 'refused' } as const;
    }
    const header = response.headers.get('Retry-After');
    if (header !== null) {
      const requestedAt = /^\d+$/u.test(header) ? now() + Number(header) * 1_000 : Date.parse(header);
      if (Number.isFinite(requestedAt)) retryAt = Math.max(retryAt, requestedAt);
    }
    return { kind: 'unavailable' } as const;
  }

  return {
    async start(input: { accessToken: string }) {
      const url = new URL('changes/startPageToken', API_URL);
      url.searchParams.set('supportsAllDrives', 'true');
      try {
        const response = await request(url, input);
        if (!response.ok) return await failure(response);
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
        if (!response.ok) return await failure(response);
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
        return response.ok || response.status === 404 ? { kind: 'stopped' } as const : await failure(response);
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
        if (!response.ok) return await failure(response);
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
