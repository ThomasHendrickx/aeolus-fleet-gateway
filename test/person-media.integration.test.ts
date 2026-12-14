import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest';

import { createRestFleetDoor } from '../src/adapters/fleet/rest-fleet-door.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaPersonCrews } from '../src/adapters/prisma/person-crews.js';
import { createGatewayApp, type GatewayApp } from '../src/app.js';
import { commission, register, signIn } from './support/argo.js';
import { migratedDatabase } from './support/database.js';
import { charlotteIn, PAGASAE_APP_CLIENT, PAGASAE_CLIENT, startFakePagasae, type FakePagasae } from './support/fake-pagasae.js'; // privacy-guard: allow private-repo
import { aFreePort, startFleetServer, type FleetServer } from './support/fleet-server.js';
import { TEST_GATEWAY_SECRET } from './support/mcp-client.js';

const SIGN_IN = 'charlotte-shared-sign-in';

let fleet: FleetServer;
let pagasae: FakePagasae; // privacy-guard: allow private-repo
let app: GatewayApp;
let prisma: PrismaClient;
let address: string;
let fleetId: string;

beforeEach(async () => {
  fleet = await startFleetServer(inject('postgresUrl'));
  const cookie = await signIn(fleet);
  const charlotteCrew = await register(fleet, await commission(fleet, { cookie, ship: { name: 'charlotte', type: 'person', kind: 'person' } }));
  const who = await createRestFleetDoor(fleet.url).whoami(charlotteCrew);
  if (!who.isOk) {
    throw new Error('charlotte is not crewed');
  }
  fleetId = who.value.fleetId;
  const databaseUrl = await migratedDatabase(inject('postgresUrl'));
  prisma = createPrismaClient(databaseUrl);
  // The gateway crewed Charlotte's person ship at an earlier sign-in.
  await createPrismaPersonCrews(prisma).save({ fleetId: who.value.fleetId, shipId: who.value.shipId, crewToken: charlotteCrew, crewedAt: new Date() });
  pagasae = await startFakePagasae(); // privacy-guard: allow private-repo
  pagasae.sharedSignIn(SIGN_IN, { ...charlotteIn(pagasae, fleetId), person_ship: who.value.shipId }); // privacy-guard: allow private-repo
  const port = await aFreePort();
  address = `http://127.0.0.1:${String(port)}`;
  app = createGatewayApp({
    databaseUrl,
    fleetUrl: fleet.url,
    logger: false,
    publicUrl: address,
    gatewaySecret: TEST_GATEWAY_SECRET,
    pagasae: { url: pagasae.url, ...PAGASAE_CLIENT }, // privacy-guard: allow private-repo
    pagasaeApp: PAGASAE_APP_CLIENT, // privacy-guard: allow private-repo
  });
  await app.server.listen({ host: '127.0.0.1', port });
  await app.restoreConnections();
});

afterEach(async () => {
  await app.close();
  await prisma.$disconnect();
  await pagasae.stop(); // privacy-guard: allow private-repo
  await fleet.stop();
});

const asCharlotte = (): Record<string, string> => ({ cookie: `aeolus_account_session=${SIGN_IN}`, 'aeolus-fleet': fleetId });

describe('a person puts media through the gateway', () => {
  it('passes through MEDIA_NOT_AVAILABLE when core has no media store', async () => {
    const response = await fetch(`${address}/people/media`, {
      method: 'POST',
      headers: { ...asCharlotte(), 'content-type': 'image/png', 'idempotency-key': 'screenshot' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });

    expect(response.status).toBe(501);
    await expect(response.json()).resolves.toMatchObject({ code: 'MEDIA_NOT_AVAILABLE' });
  });
});
