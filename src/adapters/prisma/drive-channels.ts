import { driveChannelIdSchema, driveSubscriptionIdSchema } from '../../core/drive-changes/drive-ids.js';
import { idSchema } from '@aeolus-fleet/common';

import type { DriveChannels } from '../../core/drive-changes/drive-channels.js';
import type { Db } from './client.js';

export function createPrismaDriveChannels(db: Db): DriveChannels {
  return {
    find: async (id) => {
      const row = await db.driveChannel.findUnique({ where: { fleetId_id: id } });
      return row === null ? undefined : { ...row, id: driveChannelIdSchema.parse(row.id), subscriptionId: driveSubscriptionIdSchema.parse(row.subscriptionId), fleetId: idSchema('fleet').parse(row.fleetId) };
    },
    forSubscription: async ({ fleetId, id }) => {
      const rows = await db.driveChannel.findMany({ where: { fleetId, subscriptionId: id }, orderBy: { expiresAt: 'desc' } });
      return rows.map((row) => ({ ...row, id: driveChannelIdSchema.parse(row.id), subscriptionId: driveSubscriptionIdSchema.parse(row.subscriptionId), fleetId: idSchema('fleet').parse(row.fleetId) }));
    },
    stage: async (channel) => { await db.driveChannel.create({ data: channel }); },
    bind: async (id, binding) => (await db.driveChannel.updateMany({
      where: { ...id, resourceId: null }, data: binding,
    })).count === 1,
    remove: async (id) => { await db.driveChannel.deleteMany({ where: id }); },
  };
}
