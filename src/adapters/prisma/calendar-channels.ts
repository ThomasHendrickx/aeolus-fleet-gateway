import { calendarChannelIdSchema, calendarSubscriptionIdSchema } from '../../core/calendar-changes/calendar-ids.js';
import { idSchema } from '@aeolus-fleet/common';

import type { CalendarChannels } from '../../core/calendar-changes/calendar-channels.js';
import type { Db } from './client.js';

export function createPrismaCalendarChannels(db: Db): CalendarChannels {
  return {
    find: async (id) => {
      const row = await db.calendarChannel.findUnique({ where: { fleetId_id: id } });
      return row === null ? undefined : { ...row, id: calendarChannelIdSchema.parse(row.id), subscriptionId: calendarSubscriptionIdSchema.parse(row.subscriptionId), fleetId: idSchema('fleet').parse(row.fleetId) };
    },
    forSubscription: async ({ fleetId, id }) => {
      const rows = await db.calendarChannel.findMany({ where: { fleetId, subscriptionId: id }, orderBy: { expiresAt: 'desc' } });
      return rows.map((row) => ({ ...row, id: calendarChannelIdSchema.parse(row.id), subscriptionId: calendarSubscriptionIdSchema.parse(row.subscriptionId), fleetId: idSchema('fleet').parse(row.fleetId) }));
    },
    stage: async (channel) => { await db.calendarChannel.create({ data: channel }); },
    bind: async (id, binding) => (await db.calendarChannel.updateMany({
      where: { ...id, resourceId: null }, data: binding,
    })).count === 1,
    remove: async (id) => { await db.calendarChannel.deleteMany({ where: id }); },
  };
}
