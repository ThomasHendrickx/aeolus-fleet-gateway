/** Compose Calendar subscriptions with the gateway's existing proxy and sign-in services. */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import type { FastifyInstance } from 'fastify';

import { sha256RequestHasher } from './adapters/crypto/request-hasher.js';
import type { createCalendarApi } from './adapters/google-calendar/calendar-api.js';
import { registerCalendarRoutes } from './adapters/http/calendar-routes.js';
import { createPrismaCalendarChannels } from './adapters/prisma/calendar-channels.js';
import { createPrismaCalendarSubscriptions } from './adapters/prisma/calendar-subscriptions.js';
import type { PrismaClient } from './adapters/prisma/client.js';
import { sleep } from './adapters/timers/sleep.js';
import type { AuthenticateActor } from './core/actors/authenticate-actor.js';
import type { createCalendarAuthority } from './core/calendar-changes/calendar-authority.js';
import { createCalendarNotification } from './core/calendar-changes/calendar-notification.js';
import { createCalendarService } from './core/calendar-changes/calendar-service.js';
import { createCalendarSync } from './core/calendar-changes/calendar-sync.js';
import { createDeliverCalendarChanges } from './core/calendar-changes/deliver-calendar-changes.js';
import type { ConnectionStore } from './core/connection/ports.js';
import type { CallSender } from './core/mcp-in/ports.js';
import { isNearItsEnd, isUsable } from './core/party-grants/party-grant.js';
import type { RefreshGrant } from './core/party-grants/refresh-grant.js';
import type { Clock } from './core/shared/clock.js';
import { createRoundWorker } from './round-worker.js';

const CALENDAR_ROUND_MS = 15_000;
const ROUND_BATCH_SIZE = 10;
const VERIFICATION_BYTES = 32;

export function setupCalendarChanges(deps: {
  server: FastifyInstance;
  db: PrismaClient;
  provider: ReturnType<typeof createCalendarApi>;
  publicUrl: string;
  clock: Clock;
  connections: Pick<ConnectionStore, 'connected'>;
  authenticate: AuthenticateActor;
  authorityOf: ReturnType<typeof createCalendarAuthority>;
  refreshGrant: RefreshGrant;
  sender: CallSender;
}) {
  const subscriptions = createPrismaCalendarSubscriptions(deps.db);
  const channels = createPrismaCalendarChannels(deps.db);
  const { provider } = deps;
  const hash = (value: string) => sha256RequestHasher.hash(value);
  const callbackUrl = `${deps.publicUrl.replace(/\/$/u, '')}/webhooks/calendar`;
  const authorize: Parameters<typeof createCalendarService>[0]['authorize'] = async (subscription) => {
    const authority = await deps.authorityOf(subscription);
    if (authority.kind !== 'authorized') return authority;
    const { client, grant } = authority;
    const now = deps.clock.now();
    const refreshed = isNearItsEnd(grant, now) && grant.refreshToken !== null
      ? await deps.refreshGrant({ client, grant }) : undefined;
    if (refreshed?.isOk === false) return { kind: refreshed.error.kind === 'unreachable' ? 'unavailable' : 'refused' };
    const current = refreshed?.value ?? grant;
    if (current.signedInAt.getTime() !== grant.signedInAt.getTime() || !isUsable(current, now)) return { kind: 'refused' };
    return {
      kind: 'authorized', accessToken: current.accessToken,
      binding: { personShipId: authority.personShipId, proxyShipId: authority.proxyShipId, signedInAt: authority.signedInAt },
    };
  };
  const service = createCalendarService({
    callbackUrl, clock: deps.clock, newId: randomUUID, newVerification: () => randomBytes(VERIFICATION_BYTES).toString('base64url'),
    hash, authorize, subscriptions, channels, provider,
    sync: createCalendarSync({ clock: deps.clock, list: (input) => provider.list(input), subscriptions, hash }),
    deliver: createDeliverCalendarChanges({ subscriptions, sender: deps.sender, authorize: deps.authorityOf }),
  });
  const notify = createCalendarNotification({
    clock: deps.clock, channels, reconcile: service.reconcile,
    verifies: (received, expected) => {
      const actual = hash(received);
      return actual.length === expected.length && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
    },
  });
  registerCalendarRoutes(deps.server, { authenticate: deps.authenticate, subscriptions: service, notify });
  return createRoundWorker({
    name: 'Calendar subscriptions', sleep, intervalMs: CALENDAR_ROUND_MS, log: deps.server.log,
    round: async () => {
      for (const { fleetId } of await deps.connections.connected()) {
        for (const id of await subscriptions.due(fleetId, { at: deps.clock.now(), limit: ROUND_BATCH_SIZE })) {
          await service.reconcile(id);
        }
      }
    },
  });
}
