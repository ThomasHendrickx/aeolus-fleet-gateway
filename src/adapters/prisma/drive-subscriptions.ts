import { driveSubscriptionIdSchema } from '../../core/drive-changes/drive-ids.js';
import { idSchema } from '@aeolus-fleet/common';

import type { DriveSubscription, DriveSubscriptions } from '../../core/drive-changes/subscriptions.js';
import type { DriveSubscription as StoredDriveSubscription } from './generated/client.js';
import type { PrismaClient } from './client.js';
import { createSubscriptionLocks } from './subscription-locks.js';

function subscriptionOf(row: StoredDriveSubscription | null): DriveSubscription | undefined {
  if (row === null) return undefined;
  const { fleetId, subscriberShipId, personShipId, proxyShipId, signedInAt, ...subscription } = row;
  return {
    ...subscription, id: driveSubscriptionIdSchema.parse(subscription.id), fleetId: idSchema('fleet').parse(fleetId), subscriberShipId: idSchema('ship').parse(subscriberShipId),
    binding: { personShipId: idSchema('ship').parse(personShipId), proxyShipId: idSchema('ship').parse(proxyShipId), signedInAt },
  };
}

export function createPrismaDriveSubscriptions(db: PrismaClient, databaseUrl: string): DriveSubscriptions & { close(): Promise<void> } {
  return {
    ...createSubscriptionLocks(databaseUrl, 'drive'),
    add: async ({ binding, ...subscription }) => {
      await db.driveSubscription.createMany({ data: { ...subscription, ...binding }, skipDuplicates: true });
    },
    find: async ({ fleetId, subscriberShipId, party, folderId }) => subscriptionOf(await db.driveSubscription.findUnique({
      where: { fleetId_subscriberShipId_party_folderId: { fleetId, subscriberShipId, party, folderId } },
    })),
    get: async (id) => subscriptionOf(await db.driveSubscription.findUnique({ where: { fleetId_id: id } })),
    remove: async (id) => { await db.driveSubscription.deleteMany({ where: id }); },
    schedule: async (id, nextCheckAt) => { await db.driveSubscription.updateMany({ where: id, data: { nextCheckAt } }); },
    due: async (fleetId, { at, limit }) => {
      const rows = await db.driveSubscription.findMany({
        where: { fleetId, nextCheckAt: { lte: at }, OR: [{ refusal: null }, { channels: { some: { fleetId } } }] },
        select: { id: true }, orderBy: { nextCheckAt: 'asc' }, take: limit,
      });
      return rows.map(({ id }) => ({ fleetId, id: driveSubscriptionIdSchema.parse(id) }));
    },
    pending: ({ fleetId, id }) => db.drivePendingSend.findMany({
      where: { fleetId, subscriptionId: id },
      select: { idempotencyKey: true, fileId: true, kind: true },
      orderBy: { idempotencyKey: 'asc' },
    }),
    accept: async ({ fleetId, id }, idempotencyKey) => {
      await db.drivePendingSend.deleteMany({ where: { fleetId, subscriptionId: id, idempotencyKey } });
    },
    refuse: async ({ fleetId, id }, refusal) => {
      await db.$transaction([
        db.driveSubscription.updateMany({ where: { fleetId, id }, data: { refusal } }),
        db.drivePendingSend.deleteMany({ where: { fleetId, subscriptionId: id } }),
      ]);
    },
    reset: ({ fleetId, id }, change) => db.$transaction(async (tx) => {
      const current = await tx.driveSubscription.findUnique({
        where: { fleetId_id: { fleetId, id } }, select: { syncedAt: true },
      });
      const updated = await tx.driveSubscription.updateMany({
        where: { fleetId, id, position: change.from, refusal: null },
        data: { position: null, missedAt: change.at, missedSince: current?.syncedAt ?? null, missedReason: change.reason },
      });
      if (updated.count === 0) return false;
      await tx.driveFileMembership.deleteMany({ where: { fleetId, subscriptionId: id } });
      return true;
    }),
    known: async ({ fleetId, id }, fileIds) => {
      const rows = await db.driveFileMembership.findMany({ where: { fleetId, subscriptionId: id, fileId: { in: [...fileIds] } } });
      return new Map(rows.map(({ fileId, membership }) => [fileId, membership]));
    },
    advance: ({ fleetId, id }, change) => db.$transaction(async (tx) => {
      const updated = await tx.driveSubscription.updateMany({
        where: { fleetId, id, position: change.from, refusal: null },
        data: { position: change.to, nextCheckAt: change.at, syncedAt: change.syncedAt },
      });
      if (updated.count === 0) return false;
      await tx.drivePendingSend.createMany({
        data: change.pending.map((pending) => ({ ...pending, fleetId, subscriptionId: id })),
        skipDuplicates: true,
      });
      const membership = new Map(change.membership.map((entry) => [entry.fileId, entry.membership]));
      const upserts = [...membership].map(([fileId, state]) => ({ file_id: fileId, membership: state }));
      if (upserts.length > 0) {
        await tx.$executeRaw`
          INSERT INTO drive_file_memberships (fleet_id, subscription_id, file_id, membership)
          SELECT ${fleetId}, ${id}::uuid, file_id, membership::drive_membership
          FROM jsonb_to_recordset(${JSON.stringify(upserts)}::jsonb) AS incoming(file_id text, membership text)
          ON CONFLICT (fleet_id, subscription_id, file_id) DO UPDATE SET membership = EXCLUDED.membership
        `;
      }
      return true;
    }),
  };
}
