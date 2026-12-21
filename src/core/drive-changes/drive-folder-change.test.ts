import { expect, it } from 'vitest';

import { createDriveFolderChange } from './drive-folder-change.js';

it('matches a nested file under a subscribed folder', async () => {
  const change = createDriveFolderChange((id) => Promise.resolve(
    id === 'nested-folder' ? { kind: 'found', parents: ['subscribed-folder'] } : { kind: 'unknown' },
  ));
  await expect(change({
    folderId: 'subscribed-folder', fileId: 'file', parents: ['nested-folder'],
    previous: 'outside', isTrashed: false,
  })).resolves.toEqual({ kind: 'matched', change: 'movedIn', membership: 'inside' });
});

it('withholds a removal when the ancestry cannot be established', async () => {
  const change = createDriveFolderChange(() => Promise.resolve({ kind: 'unknown' }));
  await expect(change({
    folderId: 'subscribed-folder', fileId: 'file', previous: 'inside', isTrashed: true,
  })).resolves.toEqual({ kind: 'withheld', membership: 'unknown' });
});
