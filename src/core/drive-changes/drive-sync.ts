/** Commit each Drive page together with the references it authorizes. */
import { createDriveFolderChange, type ParentLookup } from './drive-folder-change.js';
import type { driveChangeKind, driveMembership } from './drive-membership.js';

interface FeedChange {
  readonly fileId?: string | undefined;
  readonly time: string;
  readonly isRemoved?: boolean | undefined;
  readonly file?: {
    readonly isTrashed?: boolean | undefined;
    readonly version?: string | undefined;
  } | undefined;
}

type FeedPage = {
  kind: 'page';
  changes: readonly FeedChange[];
  nextPosition: string;
  isLastPage: boolean;
} | { kind: 'invalidPageToken' | 'refused' | 'unavailable' };

type Membership = ReturnType<typeof driveMembership>;
type ChangeKind = NonNullable<ReturnType<typeof driveChangeKind>>;

interface PendingChange {
  readonly fileId: string;
  readonly kind: ChangeKind;
  readonly idempotencyKey: string;
}

export function createDriveSync(deps: {
  list: (position: string) => Promise<FeedPage>;
  inspect: (id: string) => Promise<ParentLookup>;
  known: (ids: readonly string[]) => Promise<ReadonlyMap<string, Membership>>;
  advance: (page: {
    from: string; to: string; pending: readonly PendingChange[];
    membership: readonly { fileId: string; membership: Membership }[];
  }) => Promise<boolean>;
  keyOf: (change: { fileId: string; version: string; time: string }) => string;
}) {
  return async ({ folderId, position, signal }: { folderId: string; position: string; signal?: AbortSignal | undefined }) => {
    const isExpired = () => signal?.aborted === true;
    const inspect = (id: string): Promise<ParentLookup> => isExpired()
      ? Promise.resolve({ kind: 'unavailable' })
      : deps.inspect(id);
    const match = createDriveFolderChange(inspect);
    const seen = new Set([position]);
    let from = position;
    while (!isExpired()) {
      const page = await deps.list(from);
      if (isExpired()) return 'unavailable';
      if (page.kind !== 'page') return page.kind;
      if (!page.isLastPage && seen.has(page.nextPosition)) return 'unavailable';
      const previous = new Map(await deps.known(page.changes.flatMap(({ fileId }) => fileId === undefined ? [] : [fileId])));
      const pending: PendingChange[] = [];
      const updated = new Map<string, Membership>();
      for (const { fileId, file, isRemoved, time } of page.changes) {
        if (fileId === undefined) continue;
        const eligible = await inspect(fileId);
        if (eligible.kind === 'unavailable') return 'unavailable';
        if (eligible.kind === 'unknown') {
          if (previous.has(fileId)) updated.set(fileId, 'unknown');
          previous.delete(fileId);
          continue;
        }
        const matched = await match({
          folderId, fileId, parents: eligible.parents, previous: previous.get(fileId) ?? 'unknown',
          isTrashed: isRemoved === true || file?.isTrashed === true,
        });
        if (matched.kind === 'unavailable') return 'unavailable';
        previous.set(fileId, matched.membership);
        updated.set(fileId, matched.membership);
        if (matched.kind === 'matched') {
          pending.push({ fileId, kind: matched.change, idempotencyKey: deps.keyOf({ fileId, version: file?.version ?? time, time }) });
        }
      }
      if (isExpired()) return 'unavailable';
      if (!(await deps.advance({
        from, to: page.nextPosition, pending,
        membership: [...updated].map(([fileId, membership]) => ({ fileId, membership })),
      }))) return 'unavailable';
      if (page.isLastPage) return 'current';
      seen.add(page.nextPosition);
      from = page.nextPosition;
    }
    return 'unavailable';
  };
}
