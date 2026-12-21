import { describe, expect, it } from 'vitest';

import { driveChangeKind, driveMembership } from './drive-membership.js';

describe('Drive folder membership', () => {
  const ancestry = new Map([
    ['file', ['nested']],
    ['nested', ['child']],
    ['child', ['folder']],
    ['folder', []],
    ['other', []],
  ]);

  it('matches the folder itself and descendants at any depth', () => {
    expect(driveMembership({ folderId: 'folder', fileId: 'folder' }, ancestry)).toBe('inside');
    expect(driveMembership({ folderId: 'folder', fileId: 'file' }, ancestry)).toBe('inside');
    expect(driveMembership({ folderId: 'folder', fileId: 'other' }, ancestry)).toBe('outside');
  });

  it('withholds membership when the parent chain cannot be proved', () => {
    expect(driveMembership({ folderId: 'folder', fileId: 'file' }, new Map([['file', ['unknown']]]))).toBe('unknown');
    expect(driveMembership({ folderId: 'folder', fileId: 'file' }, new Map([['file', ['file']]]))).toBe('unknown');
  });
});

describe('Drive change disclosure', () => {
  it('recognizes moves into and out of the tree using both parent chains', () => {
    expect(driveChangeKind({ previous: 'outside', current: 'inside', isTrashed: false })).toBe('movedIn');
    expect(driveChangeKind({ previous: 'inside', current: 'outside', isTrashed: false })).toBe('movedOut');
  });

  it('withholds ambiguous removals even when the previous ancestry is known', () => {
    expect(driveChangeKind({ previous: 'inside', current: 'unknown', isTrashed: false })).toBeUndefined();
  });

  it('recognizes trashing when the file is still visible under current authority', () => {
    expect(driveChangeKind({ previous: 'inside', current: 'inside', isTrashed: true })).toBe('removed');
  });
});
