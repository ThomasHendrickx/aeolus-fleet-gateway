import { afterEach, describe, expect, inject, it } from 'vitest';

import { putMediaOutputSchema, receiveOutputSchema, sendOutputSchema } from '@aeolus-fleet/common';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { z } from 'zod';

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

let store: StartedTestContainer | undefined;
let tracker: string;

async function start(environment?: Record<string, string>) {
  fleet = await startFleetServer(inject('postgresUrl'), { ...(environment === undefined ? {} : { environment }) });
  const cookie = await signIn(fleet);
  const charlotteCrew = await register(fleet, await commission(fleet, { cookie, ship: { name: 'charlotte', type: 'person', kind: 'person' } }));
  tracker = await register(fleet, await commission(fleet, { cookie, ship: { name: 'tracker', type: 'issue-tracker', kind: 'app' } }));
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
}

afterEach(async () => {
  await app?.close();
  await prisma?.$disconnect();
  await pagasae?.stop(); // privacy-guard: allow private-repo
  await fleet?.stop();
  await store?.stop();
  store = undefined;
});

const asCharlotte = (): Record<string, string> => ({ cookie: `aeolus_account_session=${SIGN_IN}`, 'aeolus-fleet': fleetId });

describe('a person puts media through the gateway', () => {
  it('passes through MEDIA_NOT_AVAILABLE when core has no media store', async () => {
    await start();
    const response = await fetch(`${address}/people/media`, {
      method: 'POST',
      headers: { ...asCharlotte(), 'content-type': 'image/png', 'idempotency-key': 'screenshot' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });

    expect(response.status, await response.clone().text()).toBe(501);
    await expect(response.json()).resolves.toMatchObject({ code: 'MEDIA_NOT_AVAILABLE' });
  });
});

it('a person ship puts, names and fetches an image against core', async () => {
  const port = 4566;
  const bucket = 'person-media';
  store = await new GenericContainer('mirror.gcr.io/localstack/localstack:4.14.0')
    .withEnvironment({ SERVICES: 's3' })
    .withExposedPorts(port)
    .withWaitStrategy(Wait.forLogMessage(/^Ready\.$/m))
    .start();
  const created = await store.exec(['awslocal', 's3', 'mb', `s3://${bucket}`]);
  expect(created.exitCode).toBe(0);
  await start({
    MEDIA_STORE_BUCKET: bucket,
    MEDIA_STORE_REGION: 'us-east-1',
    MEDIA_STORE_ACCESS_KEY_ID: 'test',
    MEDIA_STORE_SECRET_ACCESS_KEY: 'test',
    MEDIA_STORE_ENDPOINT: `http://${store.getHost()}:${String(store.getMappedPort(port))}`,
  });
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA1sAAAAASUVORK5CYII=', 'base64');

  const uploaded = await fetch(`${address}/people/media`, {
    method: 'POST',
    headers: { ...asCharlotte(), 'content-type': 'image/png', 'idempotency-key': 'screenshot', 'aeolus-media-name': 'example.png' },
    body: image,
  });
  expect(uploaded.status, await uploaded.clone().text()).toBe(200);
  const { mediaId } = putMediaOutputSchema.parse(await uploaded.json());
  const sent = await fetch(`${address}/trpc/people.send`, {
    method: 'POST',
    headers: { ...asCharlotte(), 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'tracker', payload: '', idempotencyKey: 'example-message', media: [mediaId] }),
  });
  expect(sent.status).toBe(200);
  const { result: { data: { messageId } } } = z.object({ result: z.object({ data: sendOutputSchema }) }).parse(await sent.json());
  const fetched = await fetch(`${address}/people/media/${messageId}/${mediaId}`, { headers: asCharlotte() });

  expect(fetched.status).toBe(200);
  expect(fetched.headers.get('content-type')).toBe('image/png');
  expect(fetched.headers.get('content-length')).toBe(String(image.length));
  expect(Buffer.from(await fetched.arrayBuffer())).toEqual(image);
  const received = await fetch(`${fleet.url}/api/v1/ship/receive`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tracker}`, 'content-type': 'application/json' },
    body: '{}',
  });
  const delivered = receiveOutputSchema.parse(await received.json());
  expect(delivered.deliveries[0]?.media).toEqual([{ id: mediaId, name: 'example.png', contentType: 'image/png', bytes: image.length }]);
});
