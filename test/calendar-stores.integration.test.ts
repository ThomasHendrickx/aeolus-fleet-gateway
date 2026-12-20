import { afterAll, beforeAll, expect, inject, it } from 'vitest';

import { createPrismaCalendarSubscriptions } from '../src/adapters/prisma/calendar-subscriptions.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { migratedDatabase } from './support/database.js';
import { FLEET_ID, SHIP_ID } from './support/fleet-fakes.js';
import { MATHILDE_SHIP_ID } from './support/party-grant-fakes.js';

let prisma: PrismaClient;

beforeAll(async () => {
  prisma = createPrismaClient(await migratedDatabase(inject('postgresUrl')));
});

afterAll(async () => {
  await prisma.$disconnect();
});

it('recovers the provider position and pending sends as one committed change after restart', async () => {
  const subscriptions = createPrismaCalendarSubscriptions(prisma);
  const scope = { fleetId: FLEET_ID, subscriberShipId: SHIP_ID, party: 'calendar', calendarId: 'calendar@example.test' };
  const signedInAt = new Date('2026-12-20T12:00:00Z');
  const id = 'a72e56cb-9fac-43a8-b823-dff913292fb1';
  const binding = { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt };
  const pending = { idempotencyKey: 'calendar-change-1', eventId: 'event-1', kind: 'updated' as const };

  await subscriptions.add({ ...scope, id, binding, nextCheckAt: signedInAt });
  await expect(subscriptions.advance({ fleetId: FLEET_ID, id }, {
    from: null, to: 'next-sync-position', pending: [pending], at: signedInAt,
  })).resolves.toBe(true);
  await expect(subscriptions.advance({ fleetId: FLEET_ID, id }, {
    from: null, to: 'stale-attempt', pending: [{ ...pending, idempotencyKey: 'stale-send' }], at: signedInAt,
  })).resolves.toBe(false);

  const restarted = createPrismaCalendarSubscriptions(prisma);
  await expect(restarted.find(scope)).resolves.toMatchObject({ syncToken: 'next-sync-position' });
  await expect(restarted.pending({ fleetId: FLEET_ID, id })).resolves.toEqual([pending]);
});
