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
