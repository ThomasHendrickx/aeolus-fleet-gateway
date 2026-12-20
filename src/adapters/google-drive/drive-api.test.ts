import { expect, it } from 'vitest';

import { createDriveApi } from './drive-api.js';

it('reads the bound Drive feed from the saved page token and returns removals and the next position', async () => {
  const api = createDriveApi(async (url, init) => {
    expect(url.pathname).toBe('/drive/v3/changes');
    expect(url.searchParams.get('pageToken')).toBe('saved-position');
    expect(url.searchParams.get('includeRemoved')).toBe('true');
    expect(init.headers).toEqual({ authorization: 'Bearer test-access' });
    return Response.json({
      changes: [{ fileId: 'old-file', removed: true, time: '2026-12-20T00:00:00.000Z' }],
      newStartPageToken: 'next-position',
    });
  });
  expect(await api.list({ accessToken: 'test-access', pageToken: 'saved-position' })).toEqual({
    kind: 'page',
    changes: [{ fileId: 'old-file', removed: true, time: '2026-12-20T00:00:00.000Z' }],
    nextPosition: 'next-position',
    isLastPage: true,
  });
});

it('reports an invalid Drive position for baseline recovery', async () => {
  const api = createDriveApi(async () => new Response(null, { status: 410 }));
  expect(await api.list({ accessToken: 'test-access', pageToken: 'invalid' })).toEqual({ kind: 'invalidPageToken' });
});
