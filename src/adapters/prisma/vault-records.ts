import { isDeepStrictEqual } from 'node:util';

import type { Db } from './client.js';
import type { Prisma } from './generated/client.js';

export type VaultField = (field: string, value: Prisma.JsonValue) => string;
type VaultRecord = (recordType: string, recordId: string) => VaultField;

function object(value: Prisma.JsonValue): Prisma.JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid stored credential object');
  }
  return value;
}

function required(field: VaultField, { name, value }: { name: string; value: Prisma.JsonValue | undefined }): string {
  if (typeof value !== 'string') throw new Error('Invalid stored credential field');
  return field(name, value);
}

function optional(field: VaultField, { name, value }: { name: string; value: Prisma.JsonValue | undefined }): string | null {
  return value === null ? null : required(field, { name, value });
}

function partyCredential(field: VaultField, value: Prisma.JsonValue): Prisma.JsonObject {
  const credential = object(value);
  const kind = credential.kind;
  if (typeof kind !== 'string') throw new Error('Invalid stored party credential');
  switch (kind) {
    case 'none':
      return credential;
    case 'bearer':
      return { ...credential, token: required(field, { name: 'token', value: credential.token }) };
    case 'clientCredentials':
      return { ...credential, clientSecret: required(field, { name: 'clientSecret', value: credential.clientSecret }) };
    case 'personSignIn': {
      const client = object(credential.client ?? null);
      return { ...credential, client: {
        ...client,
        clientSecret: optional(field, { name: 'clientSecret', value: client.clientSecret }),
        registrationAccessToken: optional(field, { name: 'registrationAccessToken', value: client.registrationAccessToken }),
      } };
    }
    default:
      throw new Error('Unknown stored party credential');
  }
}

/** Visits the outside credential fields with the same coordinates used on regular writes. */
export async function visitVault(db: Db, { fleetId, record }: { fleetId: string; record: VaultRecord }): Promise<void> {
  const where = { fleetId };
  for (const row of await db.party.findMany({ where, select: { name: true, credential: true } })) {
    if (row.credential === null) continue;
    const credential = partyCredential(record('Party', row.name), row.credential);
    if (!isDeepStrictEqual(credential, row.credential)) {
      await db.party.update({ where: { fleetId_name: { fleetId, name: row.name } }, data: { credential } });
    }
  }
  for (const row of await db.clientSecretDraft.findMany({ where, select: { draftId: true, clientSecret: true } })) {
    const clientSecret = record('ClientSecretDraft', row.draftId)('clientSecret', row.clientSecret);
    if (clientSecret !== row.clientSecret) await db.clientSecretDraft.update({ where: { fleetId_draftId: { fleetId, draftId: row.draftId } }, data: { clientSecret } });
  }
  for (const row of await db.partyGrant.findMany({ where, select: { party: true, personShipId: true, accessToken: true, refreshToken: true } })) {
    const { party, personShipId } = row;
    const field = record('PartyGrant', JSON.stringify([party, personShipId]));
    const accessToken = field('accessToken', row.accessToken);
    const refreshToken = optional(field, { name: 'refreshToken', value: row.refreshToken });
    if (accessToken !== row.accessToken || refreshToken !== row.refreshToken) await db.partyGrant.update({ where: { fleetId_party_personShipId: { fleetId, party, personShipId } }, data: { accessToken, refreshToken } });
  }
  for (const row of await db.a2aPushConfig.findMany({ where, select: { taskId: true, id: true, token: true, authentication: true } })) {
    const { taskId, id } = row;
    const field = record('A2aPushConfig', JSON.stringify([taskId, id]));
    const token = optional(field, { name: 'token', value: row.token });
    const authentication = row.authentication === null ? undefined : field('authentication', row.authentication);
    if (token !== row.token || (authentication !== undefined && authentication !== row.authentication)) await db.a2aPushConfig.update({ where: { fleetId_taskId_id: { fleetId, taskId, id } }, data: { token, ...(authentication === undefined ? {} : { authentication }) } });
  }
  for (const row of await db.slackWorkspace.findMany({ where, select: { configAccessToken: true, configRefreshToken: true } })) {
    const field = record('SlackWorkspace', fleetId);
    const configAccessToken = field('configAccessToken', row.configAccessToken);
    const configRefreshToken = field('configRefreshToken', row.configRefreshToken);
    if (configAccessToken !== row.configAccessToken || configRefreshToken !== row.configRefreshToken) await db.slackWorkspace.update({ where, data: { configAccessToken, configRefreshToken } });
  }
  for (const row of await db.slackApp.findMany({ where, select: { appId: true, clientSecret: true, signingSecret: true, botToken: true } })) {
    const { appId } = row;
    const field = record('SlackApp', appId);
    const clientSecret = field('clientSecret', row.clientSecret);
    const signingSecret = field('signingSecret', row.signingSecret);
    const botToken = optional(field, { name: 'botToken', value: row.botToken });
    if (clientSecret !== row.clientSecret || signingSecret !== row.signingSecret || botToken !== row.botToken) await db.slackApp.update({ where: { fleetId_appId: { fleetId, appId } }, data: { clientSecret, signingSecret, botToken } });
  }
}
