import Fastify from 'fastify';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { z } from 'zod';

import { createCalendarApi } from '../src/adapters/google-calendar/calendar-api.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { setupCalendarChangesWithProvider } from '../src/calendar-changes.js';
import { err, ok } from '../src/core/shared/result.js';
import { migratedDatabase } from './support/database.js';
import { FLEET_ID, SHIP_ID } from './support/fleet-fakes.js';
import { aPartyGrant, ATTIO_CLIENT, JORIS_SHIP_ID, MATHILDE_SHIP_ID } from './support/party-grant-fakes.js';

const now = new Date('2026-12-20T14:00:00Z');
const registration = z.object({ id: z.uuid(), token: z.string() });
const proxy = MATHILDE_SHIP_ID;
let prisma: PrismaClient;

beforeAll(async () => { prisma = createPrismaClient(await migratedDatabase(inject('postgresUrl'))); });
afterAll(async () => { await prisma.$disconnect(); });

it('delivers only to the matching subscriber and retries an outstanding send after core recovers', async () => {
  const app = Fastify();
  const watches = new Map<string, z.infer<typeof registration>>();
  let isCoreAvailable = false;
  const fleetMessages = new Map<string, { to: string; payload: string }>();
  const provider = createCalendarApi((url, input) => {
    const calendar = url.pathname.includes('/one/events') ? 'one' : 'two';
    if (url.pathname.endsWith('/watch')) {
      const watch = registration.parse(JSON.parse(typeof input.body === 'string' ? input.body : ''));
      watches.set(calendar, watch);
      return Promise.resolve(Response.json({
        id: watch.id, resourceId: `${calendar}-resource`,
        resourceUri: `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events`,
        expiration: String(now.getTime() + 60 * 60_000),
      }));
    }
    if (url.pathname.endsWith('/stop')) return Promise.resolve(new Response(null, { status: 204 }));
    const isBaseline = !url.searchParams.has('syncToken');
    return Promise.resolve(Response.json({
      accessRole: 'reader',
      items: isBaseline || calendar === 'one' ? [{ id: 'event-1', etag: isBaseline ? '"1"' : '"2"' }] : [],
      nextSyncToken: isBaseline ? 'baseline' : 'position-2',
    }));
  });
  const worker = setupCalendarChangesWithProvider({
    server: app, db: prisma, publicUrl: 'https://gateway.example.test', clock: { now: () => now }, provider,
    connections: { connected: () => Promise.resolve([]) },
    authenticate: ({ crewToken }) => Promise.resolve(ok({
      kind: 'ship', fleetId: FLEET_ID, shipId: crewToken === 'first-sub' ? SHIP_ID : JORIS_SHIP_ID, scopes: [],
    })),
    authorityOf: () => Promise.resolve({
      kind: 'authorized', personShipId: MATHILDE_SHIP_ID, signedInAt: now, proxyShipId: proxy, proxyCrewToken: 'calendar-proxy',
      grant: aPartyGrant({ party: 'calendar', signedInAt: now, accessTokenEndsAt: null }), client: ATTIO_CLIENT,
    }),
    refreshGrant: () => Promise.resolve(err({ kind: 'noRefreshToken' })),
    sender: {
      send: (credential, change) => {
        expect(credential).toBe('calendar-proxy');
        if (!isCoreAvailable) return Promise.resolve(err({ code: 'UNAVAILABLE', message: 'Core unavailable' }));
        fleetMessages.set(change.idempotencyKey, { to: change.to, payload: change.payload });
        return Promise.resolve(ok({ messageId: 'msg_01m3tbfspe96yf1rnr4ank9arg' }));
      },
    },
  });
  async function subscribe(calendarId: string, credential: string) {
    return app.inject({ method: 'POST', url: '/api/v1/calendar/subscribe', headers: { authorization: `Bearer ${credential}` }, payload: { party: 'calendar', calendarId } });
  }
  async function notify() {
    const watch = registration.parse(watches.get('one'));
    return app.inject({
      method: 'POST', url: `/webhooks/calendar/${FLEET_ID}`,
      headers: { 'x-goog-channel-id': watch.id, 'x-goog-channel-token': watch.token, 'x-goog-resource-id': 'one-resource' },
    });
  }

  try {
    expect((await subscribe('one', 'first-sub')).statusCode).toBe(204);
    expect((await subscribe('two', 'second-sub')).statusCode).toBe(204);
    expect((await notify()).statusCode).toBe(503);
    expect(fleetMessages.size).toBe(0);
    isCoreAvailable = true;
    expect((await notify()).statusCode).toBe(204);
    expect((await notify()).statusCode).toBe(204);
    expect([...fleetMessages.values()]).toEqual([{ to: SHIP_ID, payload: JSON.stringify({ calendarId: 'one', eventId: 'event-1', kind: 'updated' }) }]);
    expect((await app.inject({
      method: 'POST', url: '/api/v1/calendar/unsubscribe', headers: { authorization: 'Bearer first-sub' }, payload: { party: 'calendar', calendarId: 'one' },
    })).statusCode).toBe(204);
    expect((await notify()).statusCode).toBe(404);
  } finally {
    await worker.stop();
    await app.close();
  }
});
