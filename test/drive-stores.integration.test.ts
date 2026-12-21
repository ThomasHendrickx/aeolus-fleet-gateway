import { afterAll, beforeAll, expect, inject, it } from 'vitest';

import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaDriveChannels } from '../src/adapters/prisma/drive-channels.js';
import { createPrismaDriveSubscriptions } from '../src/adapters/prisma/drive-subscriptions.js';
import { driveChannelIdSchema, driveSubscriptionIdSchema } from '../src/core/drive-changes/drive-ids.js';
import { migratedDatabase } from './support/database.js';
import { FLEET_ID, SHIP_ID } from './support/fleet-fakes.js';
import { MATHILDE_SHIP_ID } from './support/party-grant-fakes.js';

let databaseUrl: string;
let db: PrismaClient;
beforeAll(async () => {
  databaseUrl = await migratedDatabase(inject('postgresUrl'));
  db = createPrismaClient(databaseUrl);
});
afterAll(async () => { await db.$disconnect(); });

it('recovers a bound Drive channel, ancestry and pending reference together after restart', async () => {
  const at = new Date('2026-12-20T12:00:00Z');
  const id = { fleetId: FLEET_ID, id: driveSubscriptionIdSchema.parse('a72e56cb-9fac-43a8-b823-dff913292fb1') };
  const channel = { fleetId: FLEET_ID, id: driveChannelIdSchema.parse('ef452894-fdeb-4b24-bbd8-6261837d2115') };
  const store = createPrismaDriveSubscriptions(db, databaseUrl);
  const channels = createPrismaDriveChannels(db);
  const binding = { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt: at };
  const change = { fileId: 'target-file', kind: 'updated' as const, idempotencyKey: 'durable-key' };
  try {
    await store.add({ ...id, folderId: 'target-folder', subscriberShipId: SHIP_ID, party: 'drive', binding, nextCheckAt: at });
    await channels.stage({ ...channel, subscriptionId: id.id, verificationHash: 'verification-hash', resourceId: null, expiresAt: at });
    await expect(channels.bind(channel, { resourceId: 'resource', expiresAt: at })).resolves.toBe(true);
    await expect(store.advance(id, {
      from: null, to: 'saved', pending: [change],
      membership: [{ fileId: 'target-file', membership: 'inside' }], syncedAt: at, at,
    })).resolves.toBe(true);
  } finally {
    await store.close();
  }

  const restarted = createPrismaDriveSubscriptions(db, databaseUrl);
  try {
    await expect(createPrismaDriveChannels(db).find(channel)).resolves.toMatchObject({ resourceId: 'resource', subscriptionId: id.id });
    await expect(restarted.get(id)).resolves.toMatchObject({ position: 'saved' });
    await expect(restarted.pending(id)).resolves.toEqual([change]);
    await expect(restarted.known(id, ['target-file'])).resolves.toEqual(new Map([['target-file', 'inside']]));
  } finally {
    await restarted.close();
  }
});
