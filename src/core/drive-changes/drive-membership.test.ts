import { describe, expect, it } from 'vitest';

import { driveMembership } from './drive-membership.js';

describe('Drive folder membership', () => {
  const ancestry = new Map([
    ['file', ['nested']],
    ['nested', ['child']],
    ['child', ['folder']],
    ['folder', []],
    ['other', []],
  ]);

  it('matches the folder itself and descendants at any depth', () => {
    expect(driveMembership('folder', 'folder', ancestry)).toBe('inside');
    expect(driveMembership('folder', 'file', ancestry)).toBe('inside');
    expect(driveMembership('folder', 'other', ancestry)).toBe('outside');
  });

  it('withholds membership when the parent chain cannot be proved', () => {
    expect(driveMembership('folder', 'file', new Map([['file', ['unknown']]]))).toBe('unknown');
    expect(driveMembership('folder', 'file', new Map([['file', ['file']]]))).toBe('unknown');
  });
});
