import { idSchema } from '@aeolus-fleet/common';

import type { CalendarSubscription, CalendarSubscriptions } from '../../core/calendar-changes/subscriptions.js';
import type { CalendarSubscription as StoredCalendarSubscription } from './generated/client.js';
import type { PrismaClient } from './client.js';

const LOCK_TIMEOUT_MS = 120_000;

function subscriptionOf(row: StoredCalendarSubscription | null): CalendarSubscription | undefined {
  if (row === null) return undefined;
  const { fleetId, subscriberShipId, personShipId, proxyShipId, signedInAt, ...subscription } = row;
  return {
    ...subscription, fleetId: idSchema('fleet').parse(fleetId), subscriberShipId: idSchema('ship').parse(subscriberShipId),
    binding: { personShipId: idSchema('ship').parse(personShipId), proxyShipId: idSchema('ship').parse(proxyShipId), signedInAt },
  };
}

export function createPrismaCalendarSubscriptions(db: PrismaClient): CalendarSubscriptions {
  return {
    add: async ({ binding, ...subscription }) => {
      await db.calendarSubscription.createMany({ data: { ...subscription, ...binding }, skipDuplicates: true });
    },
    find: async ({ fleetId, subscriberShipId, party, calendarId }) => subscriptionOf(await db.calendarSubscription.findUnique({
      where: { fleetId_subscriberShipId_party_calendarId: { fleetId, subscriberShipId, party, calendarId } },
    })),
    get: async (id) => subscriptionOf(await db.calendarSubscription.findUnique({ where: { fleetId_id: id } })),
    remove: async (id) => { await db.calendarSubscription.deleteMany({ where: id }); },
    schedule: async (id, nextCheckAt) => { await db.calendarSubscription.updateMany({ where: id, data: { nextCheckAt } }); },
    due: async (fleetId, { at, limit }) => {
      const rows = await db.calendarSubscription.findMany({
        where: { fleetId, refusal: null, nextCheckAt: { lte: at } },
        select: { id: true }, orderBy: { nextCheckAt: 'asc' }, take: limit,
      });
      return rows.map(({ id }) => ({ fleetId, id }));
    },
    locked: (id, run) => db.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw<{ isTaken: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${'calendar:' + id.fleetId + ':' + id.id}, 0)) AS "isTaken"
      `;
      return lock?.isTaken === true ? run() : undefined;
    }, { timeout: LOCK_TIMEOUT_MS }),
    pending: ({ fleetId, id }) => db.calendarPendingSend.findMany({
      where: { fleetId, subscriptionId: id },
      select: { idempotencyKey: true, eventId: true, kind: true, calendarId: true },
      orderBy: { idempotencyKey: 'asc' },
    }),
    accept: async ({ fleetId, id }, idempotencyKey) => {
      await db.calendarPendingSend.deleteMany({ where: { fleetId, subscriptionId: id, idempotencyKey } });
    },
    refuse: async ({ fleetId, id }, refusal) => {
      await db.$transaction([
        db.calendarSubscription.updateMany({ where: { fleetId, id }, data: { refusal } }),
        db.calendarPendingSend.deleteMany({ where: { fleetId, subscriptionId: id } }),
      ]);
    },
    reset: ({ fleetId, id }, change) => db.$transaction(async (tx) => {
      const updated = await tx.calendarSubscription.updateMany({
        where: { fleetId, id, syncToken: change.from, refusal: null },
        data: { syncToken: null, missedAt: change.at },
      });
      if (updated.count === 0) return false;
      await tx.calendarEventReference.deleteMany({ where: { fleetId, subscriptionId: id } });
      return true;
    }),
    known: async ({ fleetId, id }, eventIds) => {
      const references = await db.calendarEventReference.findMany({ where: { fleetId, subscriptionId: id, eventId: { in: [...eventIds] } } });
      return new Map(references.map(({ eventId, version }) => [eventId, version]));
    },
    advance: ({ fleetId, id }, change) => db.$transaction(async (tx) => {
      const updated = await tx.calendarSubscription.updateMany({
        where: { fleetId, id, syncToken: change.from, refusal: null },
        data: { syncToken: change.to, nextCheckAt: change.at },
      });
      if (updated.count === 0) return false;
      await tx.calendarPendingSend.createMany({
        data: change.pending.map((pending) => ({ ...pending, fleetId, subscriptionId: id })),
        skipDuplicates: true,
      });
      for (const { eventId, version } of change.references ?? []) {
        const reference = { fleetId, subscriptionId: id, eventId };
        if (version === null) {
          await tx.calendarEventReference.deleteMany({ where: reference });
        } else {
          await tx.calendarEventReference.upsert({
            where: { fleetId_subscriptionId_eventId: reference },
            create: { ...reference, version }, update: { version },
          });
        }
      }
      return true;
    }),
  };
}
