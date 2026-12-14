import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest';

import { type ShipId, openMeetingOutputSchema, putMediaOutputSchema, receiveOutputSchema, sendOutputSchema } from '@aeolus-fleet/common';
import { GenericContainer, Wait } from 'testcontainers';
import { z } from 'zod';

import { createRestFleetDoor } from '../src/adapters/fleet/rest-fleet-door.js';
import { createPrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaPersonCrews } from '../src/adapters/prisma/person-crews.js';
import { createGatewayApp } from '../src/app.js';
import { commission, register, signIn } from './support/argo.js';
import { LOCALSTACK_IMAGE } from './support/container-images.js';
import { stopContainer } from './support/stop-container.js';
import { testRunLabels } from './support/test-run-labels.js';
import { migratedDatabase } from './support/database.js';
import { charlotteIn, PAGASAE_APP_CLIENT, PAGASAE_CLIENT, startFakePagasae } from './support/fake-pagasae.js'; // privacy-guard: allow private-repo
import { aFreePort, startFleetServer, type FleetServer } from './support/fleet-server.js';
import { TEST_GATEWAY_SECRET } from './support/mcp-client.js';

const SIGN_IN = 'charlotte-shared-sign-in';

let fleet: FleetServer;
const closeFixture: (() => Promise<void>)[] = [];
let address: string;
let fleetId: string;

let tracker: string;
let trackerId: ShipId;

async function start(environment?: Record<string, string>) {
  fleet = await startFleetServer(inject('postgresUrl'), { ...(environment === undefined ? {} : { environment }) });
  closeFixture.unshift(() => fleet.stop());
  const cookie = await signIn(fleet);
  const charlotteCrew = await register(fleet, await commission(fleet, { cookie, ship: { name: 'charlotte', type: 'person', kind: 'person', scopes: ['meetings:open'] } }));
  const trackerShip = await commission(fleet, { cookie, ship: { name: 'tracker', type: 'issue-tracker', kind: 'app' } });
  trackerId = trackerShip.shipId;
  tracker = await register(fleet, trackerShip);
  const who = await createRestFleetDoor(fleet.url).whoami(charlotteCrew);
  if (!who.isOk) {
    throw new Error('charlotte is not crewed');
  }
  fleetId = who.value.fleetId;
  const databaseUrl = await migratedDatabase(inject('postgresUrl'));
  const prisma = createPrismaClient(databaseUrl);
  closeFixture.unshift(() => prisma.$disconnect());
  // The gateway crewed Charlotte's person ship at an earlier sign-in.
  await createPrismaPersonCrews(prisma).save({ fleetId: who.value.fleetId, shipId: who.value.shipId, crewToken: charlotteCrew, crewedAt: new Date() });
  const pagasae = await startFakePagasae(); // privacy-guard: allow private-repo
  closeFixture.unshift(() => pagasae.stop()); // privacy-guard: allow private-repo
  pagasae.sharedSignIn(SIGN_IN, { ...charlotteIn(pagasae, fleetId), person_ship: who.value.shipId }); // privacy-guard: allow private-repo
  const port = await aFreePort();
  address = `http://127.0.0.1:${String(port)}`;
  const app = createGatewayApp({
    databaseUrl,
    fleetUrl: fleet.url,
    logger: false,
    publicUrl: address,
    gatewaySecret: TEST_GATEWAY_SECRET,
    pagasae: { url: pagasae.url, ...PAGASAE_CLIENT }, // privacy-guard: allow private-repo
    pagasaeApp: PAGASAE_APP_CLIENT, // privacy-guard: allow private-repo
  });
  closeFixture.unshift(() => app.close());
  await app.server.listen({ host: '127.0.0.1', port });
  await app.restoreConnections();
}

afterEach(async () => {
  for (const close of closeFixture.splice(0)) await close();
});

const asCharlotte = (): Record<string, string> => ({ cookie: `aeolus_account_session=${SIGN_IN}`, 'aeolus-fleet': fleetId });

function personWrites(procedure: string, input: unknown): Promise<Response> {
  return fetch(`${address}/trpc/people.${procedure}`, {
    method: 'POST',
    headers: { ...asCharlotte(), 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

function personReads(procedure: string, input: unknown): Promise<Response> {
  const url = new URL(`/trpc/people.${procedure}`, address);
  url.searchParams.set('input', JSON.stringify(input));
  return fetch(url, { headers: asCharlotte() });
}

function personAnswer<T>(schema: z.ZodType<T>, answer: unknown): T {
  return z.object({ result: z.object({ data: schema }) }).parse(answer).result.data;
}

describe("core refuses a person's media", () => {
  beforeEach(() => start());

  it('passes through MEDIA_NOT_AVAILABLE when core has no media store', async () => {
    const response = await fetch(`${address}/people/media`, {
      method: 'POST',
      headers: { ...asCharlotte(), 'content-type': 'image/png', 'idempotency-key': 'screenshot' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });

    expect(response.status, await response.clone().text()).toBe(501);
    await expect(response.json()).resolves.toMatchObject({ code: 'MEDIA_NOT_AVAILABLE' });
  });

  it('names the core refusal code when a person tries to attach unavailable media', async () => {
    const response = await personWrites('send', {
      to: 'tracker',
      payload: 'See this image',
      idempotencyKey: 'missing-image',
      media: ['med_01m3tbfspe96yf1rnr4ank0001'],
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { data: { code: 'BAD_REQUEST', fleetCode: 'MEDIA_NOT_FOUND' } } });
  });
});

it('a person ship puts, names, reads and fetches an image against core', { timeout: 120_000 }, async () => {
  const port = 4566;
  const bucket = 'person-media';
  const store = await new GenericContainer(LOCALSTACK_IMAGE)
    .withLabels(testRunLabels(inject('testRun')))
    .withEnvironment({ SERVICES: 's3' })
    .withExposedPorts(port)
    .withWaitStrategy(Wait.forLogMessage(/^Ready\.$/m))
    .start();
  closeFixture.unshift(() => stopContainer({ name: 'LocalStack', stop: () => store.stop() }));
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
  const sent = await personWrites('send', { to: 'tracker', payload: '', idempotencyKey: 'example-message', media: [mediaId] });
  expect(sent.status).toBe(200);
  const { messageId } = personAnswer(sendOutputSchema, await sent.json());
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
  const media = [{ id: mediaId, name: 'example.png', contentType: 'image/png', bytes: image.length }];
  expect(delivered.deliveries[0]?.media).toEqual(media);

  const exchange = await personReads('exchange', { otherShipId: trackerId });
  await expect(exchange.json()).resolves.toMatchObject({ result: { data: { items: [{ messageId, media }] } } });
  const chats = await personReads('exchanges', {});
  await expect(chats.json()).resolves.toMatchObject({ result: { data: { items: [{ newestMessage: { messageId, media } }] } } });

  const opened = await personWrites('openMeeting', { ships: [{ name: 'tracker' }], idempotencyKey: 'example-meeting' });
  expect(opened.status, await opened.clone().text()).toBe(200);
  const { meetingId } = personAnswer(openMeetingOutputSchema, await opened.json());
  const contributed = await personWrites('contribute', { meetingId, payload: '', media: [mediaId], idempotencyKey: 'example-contribution' });
  expect(contributed.status, await contributed.clone().text()).toBe(200);
  const contribution = personAnswer(sendOutputSchema, await contributed.json());
  const meeting = await personReads('meeting', { meetingId });
  await expect(meeting.json()).resolves.toMatchObject({
    result: { data: { contributions: { items: [{ messageId: contribution.messageId, media }] } } },
  });
});
