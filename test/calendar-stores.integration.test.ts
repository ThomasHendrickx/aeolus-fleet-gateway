import { calendarChannelIdSchema, calendarSubscriptionIdSchema } from '../src/core/calendar-changes/calendar-ids.js';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';

import { createPrismaCalendarChannels } from '../src/adapters/prisma/calendar-channels.js';
import { createPrismaFleetForgetter } from '../src/adapters/prisma/fleet-forgetter.js';
import { createPrismaCalendarSubscriptions } from '../src/adapters/prisma/calendar-subscriptions.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { migratedDatabase } from './support/database.js';
import { FLEET_ID, SHIP_ID } from './support/fleet-fakes.js';
import { MATHILDE_SHIP_ID } from './support/party-grant-fakes.js';

let prisma: PrismaClient;
let databaseUrl: string;

beforeAll(async () => {
  databaseUrl = await migratedDatabase(inject('postgresUrl'));
  prisma = createPrismaClient(databaseUrl);
});

afterAll(async () => {
  await prisma.$disconnect();
});

it('recovers the provider position and pending sends as one committed change after restart', async () => {
  const subscriptions = createPrismaCalendarSubscriptions(prisma, databaseUrl);
  const scope = { fleetId: FLEET_ID, subscriberShipId: SHIP_ID, party: 'calendar', calendarId: 'calendar@example.test' };
  const signedInAt = new Date('2026-12-20T12:00:00Z');
  const id = calendarSubscriptionIdSchema.parse('a72e56cb-9fac-43a8-b823-dff913292fb1');
  const binding = { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt };
  const pending = { calendarId: scope.calendarId, idempotencyKey: 'calendar-change-1', eventId: 'event-1', kind: 'updated' as const };

  await subscriptions.add({ ...scope, id, binding, nextCheckAt: signedInAt });
  await expect(subscriptions.advance({ fleetId: FLEET_ID, id }, {
    from: null, to: 'next-sync-position', pending: [pending], references: [{ eventId: 'event-1', version: 'v1' }], syncedAt: signedInAt, at: signedInAt,
  })).resolves.toBe(true);
  await expect(subscriptions.advance({ fleetId: FLEET_ID, id }, {
    from: null, to: 'stale-attempt', pending: [{ ...pending, idempotencyKey: 'stale-send' }], syncedAt: signedInAt, at: signedInAt,
  })).resolves.toBe(false);

  const restarted = createPrismaCalendarSubscriptions(prisma, databaseUrl);
  await expect(restarted.find(scope)).resolves.toMatchObject({ syncToken: 'next-sync-position' });
  const key = { fleetId: FLEET_ID, id };
  const detectedAt = new Date('2026-12-20T13:00:00Z');
  await expect(restarted.pending(key)).resolves.toEqual([pending]);
  await expect(restarted.known(key, ['event-1'])).resolves.toEqual(new Map([['event-1', 'v1']]));
  await expect(restarted.reset(key, { from: 'next-sync-position', at: detectedAt, reason: 'invalidSyncToken' })).resolves.toBe(true);
  await expect(restarted.find(scope)).resolves.toMatchObject({ syncToken: null, missedAt: detectedAt, missedSince: signedInAt, missedReason: 'invalidSyncToken' });
  await expect(restarted.known(key, ['event-1'])).resolves.toEqual(new Map());
  await expect(restarted.pending(key)).resolves.toEqual([pending]);
  await restarted.accept(key, pending.idempotencyKey);
  await expect(restarted.pending(key)).resolves.toEqual([]);
});

it('stages and verifies a channel within its fleet and removes it with the subscription', async () => {
  const subscriptions = createPrismaCalendarSubscriptions(prisma, databaseUrl);
  const channels = createPrismaCalendarChannels(prisma);
  const subscriptionId = calendarSubscriptionIdSchema.parse('207b874a-624e-48f0-b706-78ec149a20ee');
  const channelId = calendarChannelIdSchema.parse('ef452894-fdeb-4b24-bdd8-6261837d2115');
  const now = new Date('2026-12-20T12:00:00Z');
  const expiresAt = new Date('2026-12-20T13:00:00Z');
  const key = { fleetId: FLEET_ID, id: channelId };
  await subscriptions.add({
    fleetId: FLEET_ID, id: subscriptionId, party: 'calendar', calendarId: 'watched@example.test',
    subscriberShipId: SHIP_ID, binding: { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt: now }, nextCheckAt: now,
  });

  await channels.stage({ ...key, subscriptionId, resourceId: null, providerCalendarId: null, verificationHash: 'verification-hash', expiresAt });
  await expect(channels.find(key)).resolves.toMatchObject({ resourceId: null, subscriptionId });
  await expect(channels.bind(key, { resourceId: 'resource-1', providerCalendarId: 'watched@example.test', expiresAt })).resolves.toBe(true);
  await expect(channels.find({ ...key, fleetId: 'flt_01m4ajt7abh4rypkmdnjene67g' })).resolves.toBeUndefined();
  await expect(channels.find(key)).resolves.toMatchObject({ resourceId: 'resource-1', subscriptionId });
  await createPrismaFleetForgetter(prisma).forget(FLEET_ID);
  await expect(channels.find(key)).resolves.toBeUndefined();
});

it('continues scheduling refused subscriptions while they have channels to stop', async () => {
  const subscriptions = createPrismaCalendarSubscriptions(prisma, databaseUrl);
  const scope = { fleetId: FLEET_ID, subscriberShipId: SHIP_ID, party: 'calendar', calendarId: 'due@example.test' };
  const id = calendarSubscriptionIdSchema.parse('f8021e07-a324-42da-a287-b915784d12d3');
  const key = { fleetId: FLEET_ID, id };
  const now = new Date('2026-12-20T15:00:00Z');
  const binding = { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt: now };
  await subscriptions.add({ ...scope, id, binding, nextCheckAt: now });
  await subscriptions.advance(key, {
    from: null, to: 'position', at: now, syncedAt: now,
    pending: [{ calendarId: scope.calendarId, idempotencyKey: 'terminal', eventId: 'event-1', kind: 'updated' }],
  });

  await expect(subscriptions.due(FLEET_ID, { at: now, limit: 1 })).resolves.toEqual([key]);
  await expect(subscriptions.due('flt_01m4ajt7abh4rypkmdnjene67g', { at: now, limit: 1 })).resolves.toEqual([]);
  await subscriptions.refuse(key, 'NOT_REACHABLE');
  await expect(subscriptions.get(key)).resolves.toMatchObject({ refusal: 'NOT_REACHABLE' });
  await expect(subscriptions.pending(key)).resolves.toEqual([]);
  const channels = createPrismaCalendarChannels(prisma);
  const channel = { fleetId: FLEET_ID, id: calendarChannelIdSchema.parse('786ff8c4-5c0e-4638-96f1-750c8fd0acf6') };
  await channels.stage({
    ...channel, subscriptionId: id, resourceId: 'refused-watch', providerCalendarId: scope.calendarId,
    verificationHash: 'verification-hash', expiresAt: new Date('2026-12-20T16:00:00Z'),
  });
  await expect(subscriptions.due(FLEET_ID, { at: now, limit: 1 })).resolves.toEqual([key]);
  await channels.remove(channel);
  await expect(subscriptions.due(FLEET_ID, { at: now, limit: 1 })).resolves.toEqual([]);
});

it('excludes another gateway during reconciliation without leaving a transaction open', async () => {
  const subscriptions = createPrismaCalendarSubscriptions(prisma, databaseUrl);
  const otherGateway = createPrismaCalendarSubscriptions(prisma, databaseUrl);
  const key = { fleetId: FLEET_ID, id: calendarSubscriptionIdSchema.parse('f4c27865-3fce-4be2-943a-02f9a76447fd') };

  try {
    await expect(subscriptions.locked(key, async () => {
      await expect(otherGateway.locked(key, () => Promise.resolve('overlap'))).resolves.toBeUndefined();
      const [activity] = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND state = 'idle in transaction'
      `;
      expect(activity?.count).toBe(0);
      return 'reconciled';
    })).resolves.toBe('reconciled');

    await expect(otherGateway.locked(key, () => Promise.reject(new Error('interrupted')))).rejects.toThrow('interrupted');
    await expect(subscriptions.locked(key, () => Promise.resolve('retried'))).resolves.toBe('retried');

    await expect(subscriptions.locked(key, async () => {
      const [session] = await prisma.$queryRaw<{ isTerminated: boolean }[]>`
        SELECT pg_terminate_backend(activity.pid, 5000) AS "isTerminated"
        FROM pg_stat_activity AS activity
        JOIN pg_locks AS lock ON lock.pid = activity.pid
        WHERE activity.datname = current_database() AND lock.locktype = 'advisory'
      `;
      expect(session?.isTerminated).toBe(true);
      return 'interrupted';
    })).resolves.toBeUndefined();
    await expect(otherGateway.locked(key, () => Promise.resolve('recovered'))).resolves.toBe('recovered');
  } finally {
    await Promise.all([subscriptions.close(), otherGateway.close()]);
  }
});
