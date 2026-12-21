/** Resolve missing ancestors under the subscription's current grant. */
import { driveChangeKind, driveMembership } from './drive-membership.js';

export type ParentLookup =
  | { kind: 'found'; parents: readonly string[] }
  | { kind: 'unknown' }
  | { kind: 'unavailable' };

export function createDriveFolderChange(lookup: (fileId: string) => Promise<ParentLookup>) {
  return async (input: {
    readonly folderId: string;
    readonly fileId: string;
    readonly parents?: readonly string[];
    readonly previous: ReturnType<typeof driveMembership>;
    readonly isTrashed: boolean;
  }) => {
    const parents = new Map<string, readonly string[]>();
    if (input.parents !== undefined) parents.set(input.fileId, input.parents);
    let id = input.fileId;
    while (id !== input.folderId) {
      const current = parents.get(id);
      if (current === undefined) break;
      const parent = current[0];
      if (current.length !== 1 || parent === undefined || parents.has(parent)) break;
      if (parent === input.folderId) break;
      const found = await lookup(parent);
      if (found.kind === 'unavailable') return { kind: 'unavailable' } as const;
      if (found.kind === 'unknown') break;
      parents.set(parent, found.parents);
      id = parent;
    }
    const current = driveMembership(input, parents);
    const change = driveChangeKind({ ...input, current });
    return change === undefined ? { kind: 'withheld', membership: current } as const : { kind: 'matched', change, membership: current } as const;
  };
}
