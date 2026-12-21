/** Compose Drive watches with the gateway's fleet, grants and provider clients. */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import type { FastifyInstance } from 'fastify';

import { sha256RequestHasher } from './adapters/crypto/request-hasher.js';
import type { createDriveApi } from './adapters/google-drive/drive-api.js';
import type { createDriveEligibility } from './adapters/google-drive/drive-eligibility.js';
import { registerDriveRoutes } from './adapters/http/drive-routes.js';
import type { PrismaClient } from './adapters/prisma/client.js';
import { createPrismaDriveChannels } from './adapters/prisma/drive-channels.js';
import { createPrismaDriveSubscriptions } from './adapters/prisma/drive-subscriptions.js';
import { sleep } from './adapters/timers/sleep.js';
import type { AuthenticateActor } from './core/actors/authenticate-actor.js';
import type { ConnectionStore } from './core/connection/ports.js';
import { driveChannelIdSchema, driveSubscriptionIdSchema, type DriveSubscriptionId } from './core/drive-changes/drive-ids.js';
import { createDriveNotification } from './core/drive-changes/drive-notification.js';
import { createDriveService } from './core/drive-changes/drive-service.js';
import { createDriveSync } from './core/drive-changes/drive-sync.js';
import type { DriveSubscription, DriveSubscriptionKey, DriveGrantBinding, PendingDriveSend } from './core/drive-changes/subscriptions.js';
import type { CallSender } from './core/mcp-in/ports.js';
import { createDeliverOutsideChanges } from './core/outside-changes/deliver-outside-changes.js';
import { currentGoogleAccess } from './core/outside-changes/google-access.js';
import { googleSubscriptionParty, type createGoogleSubscriptionAuthority } from './core/outside-changes/google-subscription-authority.js';
import type { PartyGrants } from './core/party-grants/ports.js';
import type { RefreshGrant } from './core/party-grants/refresh-grant.js';
import type { PartyStore } from './core/parties/ports.js';
import type { Clock } from './core/shared/clock.js';
import { createRoundWorker } from './round-worker.js';

const DRIVE_ROUND_MS = 15_000;
const ROUND_BATCH_SIZE = 10;
const VERIFICATION_BYTES = 32;
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
export const DRIVE_RESOURCES = new Set([
  'https://drivemcp.googleapis.com/mcp/v1',
  'https://drivemcp.googleapis.com/mcp/v1self',
]);

export function setupDriveChanges(deps: {
  server: FastifyInstance;
  db: PrismaClient;
  databaseUrl: string;
  provider: ReturnType<typeof createDriveApi>;
  inspect: ReturnType<typeof createDriveEligibility>;
  publicUrl: string;
  clock: Clock;
  connections: Pick<ConnectionStore, 'connected'>;
  authenticate: AuthenticateActor;
  authorityOf: ReturnType<typeof createGoogleSubscriptionAuthority>;
  refreshGrant: RefreshGrant;
  cleanup: { parties: Pick<PartyStore, 'find'>; grants: Pick<PartyGrants, 'ofPerson'> };
  sender: CallSender;
}) {
  const subscriptions = createPrismaDriveSubscriptions(deps.db, deps.databaseUrl);
  const channels = createPrismaDriveChannels(deps.db);
  deps.server.addHook('onClose', () => subscriptions.close());
  const hash = (value: string) => sha256RequestHasher.hash(value);
  const callbackUrl = `${deps.publicUrl.replace(/\/$/u, '')}/webhooks/drive`;
  const authorize = async (subscription: DriveSubscriptionKey & { binding?: DriveGrantBinding }) => {
    const authority = await deps.authorityOf(subscription);
    if (authority.kind !== 'authorized') return authority;
    const access = await currentGoogleAccess(deps, authority);
    if (access.kind !== 'authorized') return access;
    const folder = await deps.inspect({ ...access, url: authority.url, fileId: subscription.folderId });
    if (folder.kind === 'unavailable') return { kind: 'unavailable' } as const;
    if (folder.kind !== 'eligible' || folder.mimeType !== FOLDER_MIME_TYPE) return { kind: 'refused' } as const;
    const { personShipId, proxyShipId, signedInAt } = authority;
    return { ...access, url: authority.url, binding: { personShipId, proxyShipId, signedInAt } };
  };
  const deliver = createDeliverOutsideChanges<DriveSubscriptionId, DriveSubscription, PendingDriveSend>({
    ...subscriptions, sender: deps.sender, authorize: deps.authorityOf,
    prepare: async (subscription, change) => {
      const authority = await authorize(subscription);
      if (authority.kind === 'unavailable') return { kind: 'unavailable' };
      if (authority.kind !== 'authorized') return { kind: 'withheld' };
      const item = await deps.inspect({ ...authority, fileId: change.fileId });
      if (item.kind === 'unavailable') return { kind: 'unavailable' };
      if (item.kind !== 'eligible') return { kind: 'withheld' };
      return { kind: 'send', contentType: 'application/vnd.aeolus.drive.change+json',
        // The same change can be a move for one filter and an update for another.
        payload: JSON.stringify({ fileId: change.fileId, kind: change.kind === 'removed' ? 'removed' : 'updated' }) };
    },
  });
  const service = createDriveService({
    callbackUrl, clock: deps.clock, hash, subscriptions, channels, provider: deps.provider, authorize, deliver,
    newChannelId: () => driveChannelIdSchema.parse(randomUUID()),
    newSubscriptionId: () => driveSubscriptionIdSchema.parse(randomUUID()),
    newVerification: () => randomBytes(VERIFICATION_BYTES).toString('base64url'),
    authorizeCleanup: async ({ fleetId, party: name, binding }) => {
      const party = googleSubscriptionParty(await deps.cleanup.parties.find(fleetId, name), DRIVE_RESOURCES);
      if (party?.proxyShipId !== binding.proxyShipId) return { kind: 'refused' };
      const grant = await deps.cleanup.grants.ofPerson(fleetId, { party: name, personShipId: binding.personShipId });
      if (grant?.signedInAt.getTime() !== binding.signedInAt.getTime()) return { kind: 'refused' };
      return currentGoogleAccess(deps, { grant, client: party.client });
    },
    sync: ({ subscription, accessToken, url, position, signal }) => {
      const { fleetId, id, folderId, subscriberShipId, binding } = subscription;
      const address = { fleetId, id };
      return createDriveSync({
        list: async (pageToken) => {
          const page = await deps.provider.list({ accessToken, pageToken, signal });
          if (page.kind !== 'page') return page;
          return { ...page, changes: page.changes.map(({ fileId, time, removed, file }) => ({
            fileId, time, isRemoved: removed,
            file: file === undefined ? undefined : { isTrashed: file.trashed, version: file.version },
          })) };
        },
        inspect: async (fileId) => {
          const item = await deps.inspect({ accessToken, url, fileId });
          if (item.kind === 'eligible') return { kind: 'found', parents: item.parents };
          return item.kind === 'unavailable' ? { kind: 'unavailable' } : { kind: 'unknown' };
        },
        known: (ids) => subscriptions.known(address, ids),
        advance: (page) => {
          const now = deps.clock.now();
          return subscriptions.advance(address, { ...page, at: now, syncedAt: now });
        },
        keyOf: ({ fileId, version, time }) => hash(JSON.stringify([
          'drive', fleetId, binding.proxyShipId, subscriberShipId, fileId, version, time,
        ])),
      })({ folderId, position, signal });
    },
  });
  const notify = createDriveNotification({
    clock: deps.clock, channels, reconcile: service.reconcile,
    verifies: (received, expected) => {
      const actual = hash(received);
      return actual.length === expected.length && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
    },
  });
  registerDriveRoutes(deps.server, { authenticate: deps.authenticate, subscriptions: service, notify });
  return createRoundWorker({
    name: 'Drive subscriptions', sleep, intervalMs: DRIVE_ROUND_MS, log: deps.server.log,
    round: async () => {
      for (const { fleetId } of await deps.connections.connected()) {
        for (const id of await subscriptions.due(fleetId, { at: deps.clock.now(), limit: ROUND_BATCH_SIZE })) {
          await service.reconcile(id);
        }
      }
    },
  });
}
