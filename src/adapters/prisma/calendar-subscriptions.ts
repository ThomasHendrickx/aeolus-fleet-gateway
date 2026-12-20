import { idSchema } from '@aeolus-fleet/common';

import type { CalendarSubscriptions } from '../../core/calendar-changes/subscriptions.js';
import type { PrismaClient } from './client.js';

export function createPrismaCalendarSubscriptions(db: PrismaClient): CalendarSubscriptions {
  return {
    add: async ({ binding, ...subscription }) => {
      await db.calendarSubscription.create({ data: { ...subscription, ...binding } });
    },
    find: async (key) => {
      const row = await db.calendarSubscription.findUnique({
        where: { fleetId_subscriberShipId_party_calendarId: key },
      });
      if (row === null) return undefined;
      const { fleetId, subscriberShipId, personShipId, proxyShipId, signedInAt, ...subscription } = row;
      return {
        ...subscription, fleetId: idSchema('fleet').parse(fleetId), subscriberShipId: idSchema('ship').parse(subscriberShipId),
        binding: { personShipId: idSchema('ship').parse(personShipId), proxyShipId: idSchema('ship').parse(proxyShipId), signedInAt },
      };
    },
    pending: ({ fleetId, id }) => db.calendarPendingSend.findMany({
      where: { fleetId, subscriptionId: id },
      select: { idempotencyKey: true, eventId: true, kind: true },
      orderBy: { idempotencyKey: 'asc' },
    }),
    advance: ({ fleetId, id }, change) => db.$transaction(async (tx) => {
      const updated = await tx.calendarSubscription.updateMany({
        where: { fleetId, id, syncToken: change.from },
        data: { syncToken: change.to, nextCheckAt: change.at },
      });
      if (updated.count === 0) return false;
      await tx.calendarPendingSend.createMany({
        data: change.pending.map((pending) => ({ ...pending, fleetId, subscriptionId: id })),
        skipDuplicates: true,
      });
      return true;
    }),
  };
}
