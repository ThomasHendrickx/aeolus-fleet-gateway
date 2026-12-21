import { idSchema } from '@aeolus-fleet/common';
import { Prisma } from './generated/client.js';
import { z } from 'zod';

import type { Call, CallStore, Reply } from '../../core/mcp-out/hand-call.js';
import type { Db } from './client.js';

type UploadPlan = NonNullable<Reply['uploadPlan']>;
type MediaPart = UploadPlan['attachments'][number];
// File data lives in CallMedia. Older saved replies may still carry it inline.
type StoredReply = Omit<Reply, 'uploadPlan'> & {
  readonly uploadPlan?: Omit<UploadPlan, 'attachments'> & {
    readonly attachments: readonly (Omit<MediaPart, 'data'> & { readonly data?: string })[];
  };
};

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
      data: z.string().optional(),
      encoding: z.enum(['base64', 'utf8']),
      mediaId: idSchema('media').optional(),
    })),
  }).optional(),
}) satisfies z.ZodType<StoredReply>;

const jsonObjectSchema = z.record(z.string(), z.json());

const stateSchema = z.enum(['calling', 'notSent', 'answered', 'sent', 'mayHaveRun', 'done']);

const MEDIA_PLAN_TRANSACTION_TIMEOUT_MS = 120_000;

function readCall(row: { deliveryId: string; fleetId: string; party: string; state: string; reply: unknown; media?: readonly { ordinal: number; data: string }[] }): Call {
  const reply = row.reply === null ? null : replySchema.parse(row.reply);
  const plan = reply?.uploadPlan;
  const files = new Map(row.media?.map(({ ordinal, data }) => [ordinal, data]));
  const uploadPlan = plan && {
    ...plan,
    attachments: plan.attachments.map(({ data, ...file }, ordinal) => {
      const staged = files.get(ordinal) ?? data;
      if (staged === undefined && file.mediaId === undefined) {
        throw new Error('The saved tool result is missing staged media');
      }
      return { ...file, data: staged ?? '' };
    }),
  };
  return {
    deliveryId: idSchema('delivery').parse(row.deliveryId),
    fleetId: idSchema('fleet').parse(row.fleetId),
    party: row.party,
    state: stateSchema.parse(row.state),
    reply: reply && (uploadPlan === undefined ? replySchema.omit({ uploadPlan: true }).parse(reply) : { ...reply, uploadPlan }),
  };
}

/** The gateway's calls, one row per delivery. */
export function createPrismaCalls(db: Db): CallStore {
  return {
    find: async (deliveryId) => {
      const row = await db.call.findUnique({ where: { deliveryId }, include: { media: { select: { ordinal: true, data: true } } } });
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
      const plan = call.reply?.uploadPlan;
      const attachments = plan?.attachments.map(({ data, ...file }, ordinal) => ({ data, file, ordinal })) ?? [];
      const reply = plan
        ? { ...call.reply, uploadPlan: { ...plan, attachments: attachments.map(({ file }) => file) } }
        : call.reply;
      const columns = { fleetId: call.fleetId, party: call.party, state: call.state, reply: reply === null ? Prisma.DbNull : jsonObjectSchema.parse(reply) };
      await db.$transaction(async (transaction) => {
        await transaction.call.upsert({ where: { deliveryId: call.deliveryId }, create: { deliveryId: call.deliveryId, ...columns }, update: columns });
        const pending = attachments.filter(({ file }) => file.mediaId === undefined);
        await transaction.callMedia.deleteMany({ where: { fleetId: call.fleetId, deliveryId: call.deliveryId, ordinal: { notIn: pending.map(({ ordinal }) => ordinal) } } });
        if (pending.length > 0) {
          const scope = { fleetId: call.fleetId, deliveryId: call.deliveryId };
          const staged = new Set((await transaction.callMedia.findMany({ where: scope, select: { ordinal: true } })).map(({ ordinal }) => ordinal));
          for (const { ordinal, data } of pending.filter((file) => !staged.has(file.ordinal))) {
            await transaction.callMedia.create({ data: { ...scope, ordinal, data } });
          }
        }
      }, { timeout: MEDIA_PLAN_TRANSACTION_TIMEOUT_MS });
    },
  };
}
