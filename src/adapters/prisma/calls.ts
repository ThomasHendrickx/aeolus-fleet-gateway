import { idSchema } from '@aeolus-fleet/common';
import { Prisma } from './generated/client.js';
import { z } from 'zod';

import type { Call, CallStore } from '../../core/mcp-out/hand-call.js';
import type { Db } from './client.js';

const replySchema = z.object({
  to: idSchema('ship'),
  inReplyTo: idSchema('message'),
  contentType: z.string(),
  payload: z.string(),
  idempotencyKey: z.string(),
  media: z.array(idSchema('media')).optional(),
  uploadPlan: z.object({
    result: z.object({ content: z.array(z.unknown()), structuredContent: z.record(z.string(), z.unknown()).optional(), isError: z.boolean() }),
    attachments: z.array(z.object({
      index: z.number().int().nonnegative(),
      name: z.string(),
      contentType: z.string(),
      data: z.string(),
      encoding: z.enum(['base64', 'utf8']),
      mediaId: idSchema('media').optional(),
    })),
  }).optional(),
});

const jsonObjectSchema = z.record(z.string(), z.json());

const stateSchema = z.enum(['calling', 'notSent', 'answered', 'sent', 'mayHaveRun', 'done']);

function readCall(row: { deliveryId: string; fleetId: string; party: string; state: string; reply: unknown }): Call {
  return {
    deliveryId: idSchema('delivery').parse(row.deliveryId),
    fleetId: idSchema('fleet').parse(row.fleetId),
    party: row.party,
    state: stateSchema.parse(row.state),
    reply: row.reply === null ? null : replySchema.parse(row.reply),
  };
}

/** The gateway's calls, one row per delivery. */
export function createPrismaCalls(db: Db): CallStore {
  return {
    find: async (deliveryId) => {
      const row = await db.call.findUnique({ where: { deliveryId } });
      if (!row) {
        return undefined;
      }
      return readCall(row);
    },
    sent: async ({ fleetId, party, limit, excluding }) => {
      const rows = await db.call.findMany({
        where: { fleetId, party, state: 'sent', deliveryId: { notIn: [...excluding] } },
        orderBy: { deliveryId: 'asc' },
        take: limit,
      });
      return rows.map(readCall);
    },
    save: async (call) => {
      const columns = { fleetId: call.fleetId, party: call.party, state: call.state, reply: call.reply === null ? Prisma.DbNull : jsonObjectSchema.parse(call.reply) };
      await db.call.upsert({ where: { deliveryId: call.deliveryId }, create: { deliveryId: call.deliveryId, ...columns }, update: columns });
    },
  };
}
