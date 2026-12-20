import { calendarSubscriptionIdSchema } from '../../core/calendar-changes/calendar-ids.js';
import { idSchema } from '@aeolus-fleet/common';

import type { CalendarSubscription, CalendarSubscriptions } from '../../core/calendar-changes/subscriptions.js';
import type { CalendarSubscription as StoredCalendarSubscription } from './generated/client.js';
import type { PrismaClient } from './client.js';

const LOCK_TIMEOUT_MS = 120_000;

function subscriptionOf(row: StoredCalendarSubscription | null): CalendarSubscription | undefined {
  if (row === null) return undefined;
  const { fleetId, subscriberShipId, personShipId, proxyShipId, signedInAt, ...subscription } = row;
  return {
    ...subscription, id: calendarSubscriptionIdSchema.parse(subscription.id), fleetId: idSchema('fleet').parse(fleetId), subscriberShipId: idSchema('ship').parse(subscriberShipId),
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
      return rows.map(({ id }) => ({ fleetId, id: calendarSubscriptionIdSchema.parse(id) }));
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
      const current = await tx.calendarSubscription.findUnique({
        where: { fleetId_id: { fleetId, id } }, select: { syncedAt: true },
      });
      const updated = await tx.calendarSubscription.updateMany({
        where: { fleetId, id, syncToken: change.from, refusal: null },
        data: { syncToken: null, missedAt: change.at, missedSince: current?.syncedAt ?? null, missedReason: change.reason },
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
        data: { syncToken: change.to, nextCheckAt: change.at, syncedAt: change.syncedAt },
      });
      if (updated.count === 0) return false;
      await tx.calendarPendingSend.createMany({
        data: change.pending.map((pending) => ({ ...pending, fleetId, subscriptionId: id })),
        skipDuplicates: true,
      });
      const references = new Map((change.references ?? []).map(({ eventId, version }) => [eventId, version]));
      const upserts = [...references].flatMap(([eventId, version]) => version === null ? [] : [{ event_id: eventId, version }]);
      const removals = [...references].flatMap(([eventId, version]) => version === null ? [eventId] : []);
      if (upserts.length > 0) {
        await tx.$executeRaw`
          INSERT INTO calendar_event_references (fleet_id, subscription_id, event_id, version)
          SELECT ${fleetId}, ${id}::uuid, event_id, version
          FROM jsonb_to_recordset(${JSON.stringify(upserts)}::jsonb) AS incoming(event_id text, version text)
          ON CONFLICT (fleet_id, subscription_id, event_id) DO UPDATE SET version = EXCLUDED.version
        `;
      }
      if (removals.length > 0) {
        await tx.calendarEventReference.deleteMany({ where: { fleetId, subscriptionId: id, eventId: { in: removals } } });
      }
      return true;
    }),
  };
}
