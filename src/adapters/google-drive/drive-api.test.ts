import { expect, it } from 'vitest';

import { createDriveApi } from './drive-api.js';

it('reads the bound Drive feed from the saved page token and returns removals and the next position', async () => {
  const api = createDriveApi((url, init) => {
    expect(url.pathname).toBe('/drive/v3/changes');
    expect(url.searchParams.get('pageToken')).toBe('saved-position');
    expect(url.searchParams.get('includeRemoved')).toBe('true');
    expect(init.headers).toEqual({ authorization: 'Bearer test-access' });
    return Promise.resolve(Response.json({
      changes: [{ fileId: 'old-file', removed: true, time: '2026-12-20T00:00:00.000Z' }],
      newStartPageToken: 'next-position',
    }));
  });
  expect(await api.list({ accessToken: 'test-access', pageToken: 'saved-position' })).toEqual({
    kind: 'page',
    changes: [{ fileId: 'old-file', removed: true, time: '2026-12-20T00:00:00.000Z' }],
    nextPosition: 'next-position',
    isLastPage: true,
  });
});

it('reports an invalid Drive position for baseline recovery', async () => {
  const api = createDriveApi(() => Promise.resolve(new Response(null, { status: 410 })));
  expect(await api.list({ accessToken: 'test-access', pageToken: 'invalid' })).toEqual({ kind: 'invalidPageToken' });
});

it('starts a Drive watch at the saved position and verifies the returned channel', async () => {
  const api = createDriveApi((url, init) => {
    expect(url.pathname).toBe('/drive/v3/changes/watch');
    expect(url.searchParams.get('pageToken')).toBe('baseline');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({
      id: 'channel', type: 'web_hook', address: 'https://gateway.example/webhooks/drive', token: 'verification',
    }));
    return Promise.resolve(Response.json({ id: 'channel', resourceId: 'drive-feed', expiration: '1797897600000' }));
  });
  expect(await api.watch({
    accessToken: 'test-access', pageToken: 'baseline', channelId: 'channel',
    callbackUrl: 'https://gateway.example/webhooks/drive', verification: 'verification',
  })).toEqual({ kind: 'watching', resourceId: 'drive-feed', expiresAt: new Date(1797897600000) });
});

it('gets the start page token for a baseline', async () => {
  const api = createDriveApi((url) => {
    expect(url.pathname).toBe('/drive/v3/changes/startPageToken');
    return Promise.resolve(Response.json({ startPageToken: 'baseline' }));
  });
  expect(await api.start({ accessToken: 'test-access' })).toEqual({ kind: 'position', pageToken: 'baseline' });
});

it('stops an unused Drive channel using the bound resource', async () => {
  const api = createDriveApi((url, init) => {
    expect(url.pathname).toBe('/drive/v3/channels/stop');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ id: 'channel', resourceId: 'drive-feed' }));
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  expect(await api.stop({ accessToken: 'test-access', channelId: 'channel', resourceId: 'drive-feed' }))
    .toEqual({ kind: 'stopped' });
});

it.each(['userRateLimitExceeded', 'rateLimitExceeded'])('keeps %s transient and honours Retry-After', async (reason) => {
  let now = Date.parse('2026-12-20T12:00:00Z');
  let requests = 0;
  const api = createDriveApi(() => {
    requests += 1;
    return Promise.resolve(requests === 1
      ? Response.json({ error: { errors: [{ reason }] } }, { status: 403, headers: { 'Retry-After': '60' } })
      : Response.json({ newStartPageToken: 'next' }));
  }, { now: () => now });
  const input = { accessToken: 'fixture', pageToken: 'saved' };

  await expect(api.list(input)).resolves.toEqual({ kind: 'unavailable' });
  now += 59_000;
  await expect(api.list(input)).resolves.toEqual({ kind: 'unavailable' });
  expect(requests).toBe(1);
  now += 1_000;
  await expect(api.list(input)).resolves.toMatchObject({ kind: 'page', nextPosition: 'next' });
});

it('treats a definite Drive permission refusal as permanent', async () => {
  const api = createDriveApi(() => Promise.resolve(Response.json({
    error: { errors: [{ reason: 'insufficientFilePermissions' }] },
  }, { status: 403 })));
  await expect(api.list({ accessToken: 'fixture', pageToken: 'saved' })).resolves.toEqual({ kind: 'refused' });
});

it('retries a transient Drive baseline request and returns its position', async () => {
  let requests = 0;
  const api = createDriveApi(() => {
    requests += 1;
    return Promise.resolve(requests === 1
      ? new Response(null, { status: 503 })
      : Response.json({ startPageToken: 'recovered' }));
  });

  await expect(api.start({ accessToken: 'fixture' })).resolves.toEqual({ kind: 'position', pageToken: 'recovered' });
  expect(requests).toBe(2);
});

it.each(['seconds', 'HTTP date'])('waits for Retry-After in %s before retrying Drive list', async (format) => {
  let now = Date.parse('2026-12-20T12:00:00Z');
  const earliestRetry = now + 1_000;
  const requestTimes: number[] = [];
  const retryAfter = format === 'seconds' ? '1' : new Date(earliestRetry).toUTCString();
  const api = createDriveApi(() => {
    requestTimes.push(now);
    return Promise.resolve(requestTimes.length === 1
      ? new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } })
      : Response.json({ newStartPageToken: 'next' }));
  }, {
    now: () => now,
    pause: (delay) => {
      now += delay;
      return Promise.resolve();
    },
  });

  await expect(api.list({ accessToken: 'fixture', pageToken: 'saved' })).resolves.toMatchObject({ kind: 'page', nextPosition: 'next' });
  expect(requestTimes).toHaveLength(2);
  expect(requestTimes.at(1)).toBeGreaterThanOrEqual(earliestRetry);
});

it('stops retrying a persistently failing Drive list after three attempts', async () => {
  let requests = 0;
  const api = createDriveApi(() => {
    requests += 1;
    return Promise.reject(new TypeError('Connection reset'));
  });

  await expect(api.list({ accessToken: 'fixture', pageToken: 'saved' })).resolves.toEqual({ kind: 'unavailable' });
  expect(requests).toBe(3);
});

it('does not repeat a Drive watch when Google is unavailable', async () => {
  let requests = 0;
  const api = createDriveApi(() => {
    requests += 1;
    return Promise.resolve(new Response(null, { status: 503 }));
  });

  await expect(api.watch({
    accessToken: 'fixture', pageToken: 'saved', channelId: 'channel',
    callbackUrl: 'https://gateway.example/webhooks/drive', verification: 'verification',
  })).resolves.toEqual({ kind: 'unavailable' });
  expect(requests).toBe(1);
});
