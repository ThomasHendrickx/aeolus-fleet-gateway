import { randomBytes } from 'node:crypto';

import { idSchema } from '@aeolus-fleet/common';

import type { ClientSecretDrafts } from '../../core/parties/ports.js';
import type { PrismaClient } from './client.js';
import { outsideCredentialFields } from './outside-credential-fields.js';

/** Bytes of randomness in a draft's id: the form holds it in place of the secret, so it cannot be guessed. */
const DRAFT_ID_BYTES = 32;

/**
 * Supplied client secrets kept between the client and owner steps of adding
 * a server (oauth-fixed-clients Q1), one row per draft under an unguessable
 * id. Keeping one removes the expired ones first, by the expiry index.
 */
export function createPrismaClientSecretDrafts(db: PrismaClient): ClientSecretDrafts {
  return {
    keep: async ({ fleetId, url, clientId, clientSecret, expiresAt }, at) => {
      const draftId = randomBytes(DRAFT_ID_BYTES).toString('base64url');
      const sealed = outsideCredentialFields(fleetId, { recordType: 'ClientSecretDraft', recordId: draftId }).seal('clientSecret', clientSecret);
      await db.$transaction([db.clientSecretDraft.deleteMany({ where: { expiresAt: { lte: at } } }), db.clientSecretDraft.create({ data: { fleetId, draftId, url, clientId, clientSecret: sealed, expiresAt } })]);
      return draftId;
    },
    find: async (fleetId, { draftId, at }) => {
      const row = await db.clientSecretDraft.findUnique({ where: { fleetId_draftId: { fleetId, draftId } } });
      if (row === null || row.expiresAt.getTime() <= at.getTime()) {
        return undefined;
      }
      return { fleetId: idSchema('fleet').parse(row.fleetId), url: row.url, clientId: row.clientId, clientSecret: outsideCredentialFields(fleetId, { recordType: 'ClientSecretDraft', recordId: draftId }).openString('clientSecret', row.clientSecret), expiresAt: row.expiresAt };
    },
    end: async (fleetId, draftId) => {
      await db.clientSecretDraft.deleteMany({ where: { fleetId, draftId } });
    },
  };
}
