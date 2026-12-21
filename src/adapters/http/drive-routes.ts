import { driveChannelIdSchema } from '../../core/drive-changes/drive-ids.js';
import { idSchema } from '@aeolus-fleet/common';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { AuthenticateActor } from '../../core/actors/authenticate-actor.js';
import type { createDriveNotification } from '../../core/drive-changes/drive-notification.js';
import type { createDriveService } from '../../core/drive-changes/drive-service.js';

const DRIVE_WEBHOOK = '/webhooks/drive';
// Give Google a prompt answer even when a provider or fleet call is still in flight.
const WEBHOOK_DEADLINE_MS = 5_000;
const subscription = z.strictObject({ party: z.string().min(1).max(128), folderId: z.string().min(1).max(1024) });
const headers = z.object({
  'x-goog-channel-id': driveChannelIdSchema,
  'x-goog-channel-token': z.string().min(1).max(256),
  'x-goog-resource-id': z.string().min(1).max(1024),
});
const path = z.object({ fleetId: idSchema('fleet') });

export function registerDriveRoutes(server: FastifyInstance, deps: {
  authenticate: AuthenticateActor;
  subscriptions: Omit<ReturnType<typeof createDriveService>, 'reconcile'>;
  notify: ReturnType<typeof createDriveNotification>;
}): void {
  for (const action of ['subscribe', 'unsubscribe', 'status'] as const) {
    server.post(`/api/v1/drive/${action}`, async (request, reply) => {
      const match = /^Bearer ([^\s]+)$/iu.exec(request.headers.authorization ?? '');
      const crewToken = match?.[1];
      if (crewToken === undefined) return reply.code(401).send();
      const actor = await deps.authenticate({ crewToken });
      if (!actor.isOk || actor.value.kind !== 'ship') return reply.code(401).send();
      const input = subscription.safeParse(request.body);
      if (!input.success) return reply.code(400).send();
      const key = { ...input.data, fleetId: actor.value.fleetId, subscriberShipId: actor.value.shipId };
      if (action === 'status') {
        const status = await deps.subscriptions.status(key);
        return status === undefined ? reply.code(404).send() : reply.send(status);
      }
      const result = await deps.subscriptions[action](key);
      if (result === 'unavailable') return reply.code(503).send();
      if (result === 'refused') return reply.code(403).send();
      return reply.code(204).send();
    });
  }

  server.post(`${DRIVE_WEBHOOK}/:fleetId`, async (request, reply) => {
    const params = path.safeParse(request.params);
    const notification = headers.safeParse(request.headers);
    if (!params.success || !notification.success) return reply.code(404).send();
    const controller = new AbortController();
    const deadline = Promise.withResolvers<'unavailable'>();
    const timer = setTimeout(() => {
      controller.abort();
      deadline.resolve('unavailable');
    }, WEBHOOK_DEADLINE_MS);
    const notified = deps.notify({
      fleetId: params.data.fleetId,
      channelId: notification.data['x-goog-channel-id'],
      verification: notification.data['x-goog-channel-token'],
      resourceId: notification.data['x-goog-resource-id'],
    }, controller.signal);
    const result = await Promise.race([notified, deadline.promise]).finally(() => { clearTimeout(timer); });
    if (result === 'unknown') return reply.code(404).send();
    if (result === 'unavailable') return reply.code(503).send();
    if (result === 'refused') return reply.code(403).send();
    return reply.code(204).send();
  });
}
