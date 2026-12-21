import { expect, it } from 'vitest';

import { createDriveSync } from './drive-sync.js';

it('keeps a matching Drive reference with the position and withholds an ineligible item', async () => {
  const committed: unknown[] = [];
  const sync = createDriveSync({
    list: () => Promise.resolve({
      kind: 'page', nextPosition: 'next', isLastPage: true,
      changes: [
        { fileId: 'visible', time: 'now', file: { version: '4', parents: ['child'] } },
        { fileId: 'hidden', time: 'now', file: { version: '4', parents: ['root'] } },
      ],
    }),
    inspect: (id) => Promise.resolve(id === 'hidden' ? { kind: 'unknown' } : {
      kind: 'found', parents: id === 'child' ? ['root'] : ['child'],
    }),
    known: () => Promise.resolve(new Map()),
    advance: (page) => { committed.push(page); return Promise.resolve(true); },
    keyOf: ({ fileId, version }) => fileId + ':' + version,
  });
  await expect(sync({ folderId: 'root', position: 'start' })).resolves.toBe('current');
  expect(committed).toEqual([{
    from: 'start', to: 'next',
    pending: [{ idempotencyKey: 'visible:4', fileId: 'visible', kind: 'updated' }],
    membership: [{ fileId: 'visible', membership: 'inside' }],
  }]);
});
