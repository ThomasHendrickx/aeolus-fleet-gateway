import Fastify from 'fastify';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { z } from 'zod';

import { createRestFleetDoor } from '../src/adapters/fleet/rest-fleet-door.js';
import { createDriveApi } from '../src/adapters/google-drive/drive-api.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { setupDriveChanges } from '../src/drive-changes.js';
import { err, ok } from '../src/core/shared/result.js';
import { migratedDatabase } from './support/database.js';
import { commission, register, signIn } from './support/argo.js';
import { startFleetServer, type FleetServer } from './support/fleet-server.js';
import { receiveOne, receiveAnyMore } from './support/ship.js';
import { anAttioParty, aPartyGrant, ATTIO_CLIENT, MATHILDE_SHIP_ID } from './support/party-grant-fakes.js';

const start = new Date('2026-12-20T14:00:00Z');
const registration = z.object({ id: z.uuid(), token: z.string() });
let prisma: PrismaClient;
let databaseUrl: string;

let fleet: FleetServer;
beforeAll(async () => {
  databaseUrl = await migratedDatabase(inject('postgresUrl'));
  prisma = createPrismaClient(databaseUrl);
  fleet = await startFleetServer(inject('fleetTemplateUrl'));
});
afterAll(async () => { await fleet.stop(); await prisma.$disconnect(); });

it('keeps one fleet message through a lost reply, gateway restart, overlapping channels and matching filters', async () => {
  const door = createRestFleetDoor(fleet.url);
  const cookie = await signIn(fleet);
  const first = await commission(fleet, { cookie, ship: { name: 'first-sub', type: 'agent' } });
  const second = await commission(fleet, { cookie, ship: { name: 'second-sub', type: 'agent' } });
  const proxy = await commission(fleet, { cookie, ship: { name: 'drive-proxy', type: 'gateway', kind: 'app' } });
  const [firstToken, secondToken, proxyToken] = await Promise.all([register(fleet, first), register(fleet, second), register(fleet, proxy)]);
  const who = await door.whoami(firstToken);
  if (!who.isOk) throw new Error('Expected the commissioned subscriber');
  const { fleetId } = who.value;
  let app = Fastify();
  let now = start;
  const watches = new Map<string, z.infer<typeof registration>>();
  const driveUrl = 'https://drivemcp.googleapis.com/mcp/v1self';
  const client = { ...ATTIO_CLIENT, issuer: 'https://accounts.google.com', resource: driveUrl };
  const grant = aPartyGrant({ fleetId, party: 'drive', signedInAt: start, accessTokenEndsAt: null });
  const driveParty = anAttioParty({ fleetId, name: 'drive', url: driveUrl, proxyShipId: proxy.shipId, credential: { kind: 'personSignIn', client } });
  const stopped = new Set<string>();
  let hasAuthority = true;
  let isCoreAvailable = false;
  let shouldLoseReply = false;
  const attempted: string[] = [];
  const storedIds: string[] = [];
  let hasChange = false;
  let isPositionInvalid = false;
  const provider = createDriveApi((url, input) => {
    if (url.pathname.endsWith('/watch')) {
      const watch = registration.extend({ address: z.url() }).parse(JSON.parse(typeof input.body === 'string' ? input.body : ''));
      watches.set(watch.id, watch);
      return Promise.resolve(Response.json({
        id: watch.id, resourceId: 'drive-feed', expiration: String(now.getTime() + 60 * 60_000),
      }));
    }
    if (url.pathname.endsWith('/stop')) {
      const stop = z.object({ id: z.uuid() }).parse(JSON.parse(typeof input.body === 'string' ? input.body : ''));
      stopped.add(stop.id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.pathname.endsWith('/startPageToken')) {
      return Promise.resolve(Response.json({ startPageToken: isPositionInvalid ? 'recovered' : 'baseline' }));
    }
    if (isPositionInvalid && url.searchParams.get('pageToken') === 'position-2') {
      return Promise.resolve(new Response(null, { status: 410 }));
    }
    const hasEvent = hasChange && url.searchParams.get('pageToken') === 'baseline';
    return Promise.resolve(Response.json({
      changes: hasEvent ? [{ fileId: 'drive-file', time: start.toISOString(), file: { version: '2', parents: ['child'] } }] : [],
      newStartPageToken: hasEvent ? 'position-2' : url.searchParams.get('pageToken'),
    }));
  });
  const mount = () => setupDriveChanges({
    server: app, db: prisma, databaseUrl, publicUrl: 'https://gateway.example.test', clock: { now: () => now }, provider,
    connections: { connected: () => Promise.resolve([]) },
    authenticate: ({ crewToken }) => Promise.resolve(ok({
      kind: 'ship', fleetId, shipId: crewToken === firstToken ? first.shipId : second.shipId, scopes: [],
    })),
    authorityOf: () => Promise.resolve(hasAuthority ? {
      kind: 'authorized', personShipId: MATHILDE_SHIP_ID, signedInAt: start, proxyShipId: proxy.shipId, proxyCrewToken: proxyToken,
      grant, client, url: driveUrl,
    } : { kind: 'refused' }),
    inspect: ({ fileId }) => Promise.resolve({
      kind: 'eligible', mimeType: fileId === 'drive-file' ? 'application/pdf' : 'application/vnd.google-apps.folder',
      parents: fileId === 'drive-file' ? ['child'] : fileId === 'child' ? ['one'] : [],
    }),
    cleanup: {
      parties: { find: () => Promise.resolve(driveParty) },
      grants: { ofPerson: () => Promise.resolve(grant) },
    },
    refreshGrant: () => Promise.resolve(err({ kind: 'noRefreshToken' })),
    sender: {
      send: async (credential, change) => {
        expect(credential === proxyToken).toBe(true);
        if (!isCoreAvailable) return err({ code: 'UNAVAILABLE', message: 'Core unavailable' });
        attempted.push(change.idempotencyKey);
        const accepted = await door.send(credential, change);
        if (accepted.isOk) storedIds.push(accepted.value.messageId);
        if (shouldLoseReply && accepted.isOk) return err({ code: 'UNAVAILABLE', message: 'Send stored, reply lost' });
        return accepted;
      },
    },
  });
  let worker = mount();
  const lastWatch = () => registration.parse([...watches.values()].at(-1));
  async function subscribe(folderId: string, credential: string) {
    return app.inject({ method: 'POST', url: '/api/v1/drive/subscribe', headers: { authorization: `Bearer ${credential}` }, payload: { party: 'drive', folderId } });
  }
  async function notify(watch = lastWatch(), options: { resource?: string; fleet?: string } = {}) {
    return app.inject({
      method: 'POST', url: `/webhooks/drive/${options.fleet ?? fleetId}`,
      headers: { 'x-goog-channel-id': watch.id, 'x-goog-channel-token': watch.token, 'x-goog-resource-id': options.resource ?? 'drive-feed' },
    });
  }

  try {
    expect((await subscribe('one', firstToken)).statusCode).toBe(204);
    const initial = lastWatch();
    expect((await subscribe('two', secondToken)).statusCode).toBe(204);
    const unrelated = lastWatch();
    expect((await subscribe('child', firstToken)).statusCode).toBe(204);
    expect((await notify(initial, { resource: 'different-resource' })).statusCode).toBe(404);
    expect((await notify(initial, { fleet: 'flt_01m4ajt7abh4rypkmdnjene67g' })).statusCode).toBe(404);
    expect((await notify({ ...initial, id: '1486d9fc-2193-4271-8320-794c9902add5' })).statusCode).toBe(404);
    hasChange = true;
    expect((await notify(unrelated)).statusCode).toBe(204);
    expect((await notify(initial)).statusCode).toBe(503);
    expect(storedIds).toHaveLength(0);
    isCoreAvailable = true;
    shouldLoseReply = true;
    expect((await notify(initial)).statusCode).toBe(503);
    expect(storedIds).toHaveLength(1);

    await worker.stop();
    await app.close();
    app = Fastify();
    worker = mount();
    shouldLoseReply = false;
    const overlapping = lastWatch();
    const old = initial;
    now = new Date(start.getTime() + 56 * 60_000);
    expect((await notify(old)).statusCode).toBe(204);
    const renewed = lastWatch();
    expect(renewed.id).not.toBe(old.id);
    expect((await notify(old)).statusCode).toBe(404);
    expect((await notify(renewed)).statusCode).toBe(204);
    expect((await notify(overlapping)).statusCode).toBe(204);
    const renewedOverlap = lastWatch();
    expect(attempted).toHaveLength(3);
    expect(new Set(attempted).size).toBe(1);
    expect(storedIds).toHaveLength(3);
    expect(new Set(storedIds).size).toBe(1);
    await expect(receiveOne(fleet, firstToken)).resolves.toMatchObject({
      senderShipId: proxy.shipId, payload: JSON.stringify({ fileId: 'drive-file', kind: 'updated' }),
    });
    await expect(receiveAnyMore(fleet, firstToken)).resolves.toBeUndefined();
    await expect(receiveAnyMore(fleet, secondToken)).resolves.toBeUndefined();
    isPositionInvalid = true;
    expect((await notify(renewed)).statusCode).toBe(204);
    const recovered = lastWatch();
    expect(recovered.id).not.toBe(renewed.id);
    const status = await app.inject({
      method: 'POST', url: '/api/v1/drive/status', headers: { authorization: `Bearer ${firstToken}` },
      payload: { party: 'drive', folderId: 'one' },
    });
    expect(status.json()).toMatchObject({ isCurrent: true, missedWindow: { reason: 'invalidPageToken' } });
    hasAuthority = false;
    expect((await notify(renewedOverlap)).statusCode).toBe(403);
    expect((await app.inject({
      method: 'POST', url: '/api/v1/drive/unsubscribe', headers: { authorization: `Bearer ${firstToken}` }, payload: { party: 'drive', folderId: 'one' },
    })).statusCode).toBe(204);
    expect(stopped.has(recovered.id)).toBe(true);
    expect((await notify(recovered)).statusCode).toBe(404);
  } finally {
    await worker.stop();
    await app.close();
  }
});
