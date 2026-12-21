/** Resolve whether the available parent entries prove membership in the folder. */
export function driveMembership(
  { folderId, fileId }: { folderId: string; fileId: string },
  parents: ReadonlyMap<string, readonly string[]>,
): 'inside' | 'outside' | 'unknown' {
  const visited = new Set<string>();
  let current = fileId;
  while (current !== folderId) {
    if (visited.has(current)) return 'unknown';
    visited.add(current);
    const entries = parents.get(current);
    if (entries?.length === 0) return 'outside';
    const parent = entries?.[0];
    if (entries?.length !== 1 || parent === undefined) return 'unknown';
    current = parent;
  }
  return 'inside';
}

type Membership = ReturnType<typeof driveMembership>;

export function driveChangeKind({ previous, current, isTrashed }: {
  readonly previous: Membership;
  readonly current: Membership;
  readonly isTrashed: boolean;
}): 'movedIn' | 'movedOut' | 'removed' | 'updated' | undefined {
  if (current === 'unknown') return undefined;
  if (isTrashed) return previous === 'inside' || current === 'inside' ? 'removed' : undefined;
  if (current === 'inside') return previous === 'outside' ? 'movedIn' : 'updated';
  return previous === 'inside' ? 'movedOut' : undefined;
}
