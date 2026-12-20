import Fastify from 'fastify';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { z } from 'zod';

import { createRestFleetDoor } from '../src/adapters/fleet/rest-fleet-door.js';
import { createCalendarApi } from '../src/adapters/google-calendar/calendar-api.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { setupCalendarChanges } from '../src/calendar-changes.js';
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
  const proxy = await commission(fleet, { cookie, ship: { name: 'calendar-proxy', type: 'gateway', kind: 'app' } });
  const [firstToken, secondToken, proxyToken] = await Promise.all([register(fleet, first), register(fleet, second), register(fleet, proxy)]);
  const who = await door.whoami(firstToken);
  if (!who.isOk) throw new Error('Expected the commissioned subscriber');
  const { fleetId } = who.value;
  let app = Fastify();
  let now = start;
  const watches = new Map<string, z.infer<typeof registration>>();
  const calendarUrl = 'https://calendarmcp.googleapis.com/mcp/v1';
  const client = { ...ATTIO_CLIENT, issuer: 'https://accounts.google.com', resource: calendarUrl };
  const grant = aPartyGrant({ fleetId, party: 'calendar', signedInAt: start, accessTokenEndsAt: null });
  const calendarParty = anAttioParty({ fleetId, name: 'calendar', url: calendarUrl, proxyShipId: proxy.shipId, credential: { kind: 'personSignIn', client } });
  const stopped = new Set<string>();
  let hasAuthority = true;
  let isCoreAvailable = false;
  let shouldLoseReply = false;
  const attempted: string[] = [];
  const storedIds: string[] = [];
  const provider = createCalendarApi((url, input) => {
    const filter = url.pathname.split('/')[4] ?? 'two';
    const calendar = filter === 'primary' ? 'one' : filter;
    if (url.pathname.endsWith('/watch')) {
      const watch = registration.parse(JSON.parse(typeof input.body === 'string' ? input.body : ''));
      watches.set(filter, watch);
      return Promise.resolve(Response.json({
        id: watch.id, resourceId: `${calendar}-resource`,
        resourceUri: `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events`,
        expiration: String(now.getTime() + 60 * 60_000),
      }));
    }
    if (url.pathname.endsWith('/stop')) {
      const stop = z.object({ id: z.uuid() }).parse(JSON.parse(typeof input.body === 'string' ? input.body : ''));
      stopped.add(stop.id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    const isBaseline = !url.searchParams.has('syncToken');
    return Promise.resolve(Response.json({
      accessRole: 'reader',
      items: isBaseline || calendar === 'one' ? [{ id: 'event-1', etag: isBaseline ? '"1"' : '"2"' }] : [],
      nextSyncToken: isBaseline ? 'baseline' : 'position-2',
    }));
  });
  const mount = () => setupCalendarChanges({
    server: app, db: prisma, databaseUrl, publicUrl: 'https://gateway.example.test', clock: { now: () => now }, provider,
    connections: { connected: () => Promise.resolve([]) },
    authenticate: ({ crewToken }) => Promise.resolve(ok({
      kind: 'ship', fleetId, shipId: crewToken === firstToken ? first.shipId : second.shipId, scopes: [],
    })),
    authorityOf: () => Promise.resolve(hasAuthority ? {
      kind: 'authorized', personShipId: MATHILDE_SHIP_ID, signedInAt: start, proxyShipId: proxy.shipId, proxyCrewToken: proxyToken,
      grant, client,
    } : { kind: 'refused' }),
    cleanup: {
      parties: { find: () => Promise.resolve(calendarParty) },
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
  async function subscribe(calendarId: string, credential: string) {
    return app.inject({ method: 'POST', url: '/api/v1/calendar/subscribe', headers: { authorization: `Bearer ${credential}` }, payload: { party: 'calendar', calendarId } });
  }
  async function notify(watch = registration.parse(watches.get('one'))) {
    return app.inject({
      method: 'POST', url: `/webhooks/calendar/${fleetId}`,
      headers: { 'x-goog-channel-id': watch.id, 'x-goog-channel-token': watch.token, 'x-goog-resource-id': 'one-resource' },
    });
  }

  try {
    expect((await subscribe('one', firstToken)).statusCode).toBe(204);
    expect((await subscribe('two', secondToken)).statusCode).toBe(204);
    expect((await subscribe('primary', firstToken)).statusCode).toBe(204);
    expect((await notify()).statusCode).toBe(503);
    expect(storedIds).toHaveLength(0);
    isCoreAvailable = true;
    shouldLoseReply = true;
    expect((await notify()).statusCode).toBe(503);
    expect(storedIds).toHaveLength(1);

    await worker.stop();
    await app.close();
    app = Fastify();
    worker = mount();
    shouldLoseReply = false;
    const old = registration.parse(watches.get('one'));
    now = new Date(start.getTime() + 56 * 60_000);
    expect((await notify(old)).statusCode).toBe(204);
    const renewed = registration.parse(watches.get('one'));
    expect(renewed.id).not.toBe(old.id);
    expect((await notify(old)).statusCode).toBe(404);
    expect((await notify(renewed)).statusCode).toBe(204);
    expect((await notify(registration.parse(watches.get('primary')))).statusCode).toBe(204);
    expect(attempted).toHaveLength(3);
    expect(new Set(attempted).size).toBe(1);
    expect(storedIds).toHaveLength(3);
    expect(new Set(storedIds).size).toBe(1);
    await expect(receiveOne(fleet, firstToken)).resolves.toMatchObject({
      senderShipId: proxy.shipId, payload: JSON.stringify({ calendarId: 'one', eventId: 'event-1', kind: 'updated' }),
    });
    await expect(receiveAnyMore(fleet, firstToken)).resolves.toBeUndefined();
    await expect(receiveAnyMore(fleet, secondToken)).resolves.toBeUndefined();
    hasAuthority = false;
    expect((await app.inject({
      method: 'POST', url: '/api/v1/calendar/unsubscribe', headers: { authorization: `Bearer ${firstToken}` }, payload: { party: 'calendar', calendarId: 'one' },
    })).statusCode).toBe(204);
    expect(stopped.has(renewed.id)).toBe(true);
    expect((await notify()).statusCode).toBe(404);
  } finally {
    await worker.stop();
    await app.close();
  }
});
