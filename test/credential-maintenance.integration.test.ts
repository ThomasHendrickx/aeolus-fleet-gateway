import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { afterEach, beforeEach, expect, inject, it } from 'vitest';

import { createCredentialFields } from '../src/adapters/crypto/credential-fields.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { migratedDatabase } from './support/database.js';

const execute = promisify(execFile);
const fleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const slackFleetId = 'flt_01m4ajt7abh4rypkmdnjene67g';
const at = new Date('2026-12-13T10:00:00.000Z');
const firstKey = Buffer.alloc(32, 1).toString('base64url');
const secondKey = Buffer.alloc(32, 2).toString('base64url');
let databaseUrl: string;
let db: PrismaClient;

beforeEach(async () => {
  databaseUrl = await migratedDatabase(inject('postgresUrl'));
  db = createPrismaClient(databaseUrl);
});

afterEach(async () => {
  await db.$disconnect();
});

function maintenance(command: string, { key, currentKey = '' }: { key: string; currentKey?: string }) {
  return execute(process.execPath, ['--import', 'tsx', 'src/bin/aeolus-gateway.ts', command], {
    env: { ...process.env, DATABASE_URL: databaseUrl, GATEWAY_CREDENTIAL_KEY: key, GATEWAY_PREVIOUS_CREDENTIAL_KEY: currentKey },
  });
}

async function seedVault() {
  const party = { fleetId, kind: 'mcpServer', state: 'crewed', approvedAt: at, requestId: 'request', requestHash: 'hash' };
  await db.party.createMany({ data: [
    { ...party, name: 'bearer', credential: { kind: 'bearer', token: 'bearer-value' } },
    { ...party, name: 'client', credential: { kind: 'clientCredentials', clientId: 'public', clientSecret: 'client-value' } },
    { ...party, name: 'sign-in', credential: { kind: 'personSignIn', client: { clientId: 'public', clientSecret: null, registrationAccessToken: 'registration-value' } } },
  ] });
  await db.clientSecretDraft.create({ data: { fleetId, draftId: 'draft', clientId: 'public', clientSecret: 'draft-value', url: 'https://example.test', expiresAt: at } });
  await db.partyGrant.create({ data: { fleetId, party: 'sign-in', personShipId: 'person', accountId: 'account', accessToken: 'access-value', refreshToken: 'refresh-value', signedInAt: at } });
  await db.a2aPushConfig.create({ data: { fleetId, id: 'hook', taskId: 'task', party: 'client', url: 'https://example.test', token: 'hook-value', authentication: { scheme: 'Bearer', credentials: 'authentication-value' }, createdAt: at, noticedMark: 'mark', isFollowing: true } });
  await db.slackWorkspace.create({ data: { fleetId, teamId: 'team', connectedByShipId: 'person', connectedByName: 'person', connectedAt: at, configAccessToken: 'config-access-value', configRefreshToken: 'config-refresh-value', configExpiresAt: at, isConfigRefused: false } });
  await db.slackApp.create({ data: { fleetId: slackFleetId, appId: 'app', clientId: 'public', clientSecret: 'slack-client-value', signingSecret: 'signing-value', botToken: 'bot-value', installUrl: 'https://example.test', name: 'app', madeAt: at } });
}

async function vault() {
  return {
    parties: await db.party.findMany({ where: { fleetId }, orderBy: { name: 'asc' }, select: { name: true, credential: true } }),
    draft: await db.clientSecretDraft.findFirstOrThrow({ where: { fleetId }, select: { clientSecret: true } }),
    grant: await db.partyGrant.findFirstOrThrow({ where: { fleetId }, select: { accessToken: true, refreshToken: true } }),
    hook: await db.a2aPushConfig.findFirstOrThrow({ where: { fleetId }, select: { token: true, authentication: true } }),
    workspace: await db.slackWorkspace.findFirstOrThrow({ where: { fleetId }, select: { configAccessToken: true, configRefreshToken: true } }),
    app: await db.slackApp.findFirstOrThrow({ where: { fleetId: slackFleetId }, select: { clientSecret: true, signingSecret: true, botToken: true } }),
  };
}

async function expectVaultOpens(key: string) {
  const stored = await vault();
  const fields = createCredentialFields({ GATEWAY_CREDENTIAL_KEY: key });
  function opens({ recordType, recordId, field }: { recordType: string; recordId: string; field: string }, { sealed, value }: { sealed: unknown; value: unknown }) {
    expect(typeof sealed).toBe('string');
    if (typeof sealed !== 'string') throw new Error('Expected a sealed field');
    expect(fields.open({ fleetId: recordType === 'SlackApp' ? slackFleetId : fleetId, recordType, recordId, field }, sealed)).toEqual(value);
  }
  const [bearer, client, signIn] = stored.parties;
  expect(bearer?.credential).toMatchObject({ kind: 'bearer' });
  expect(client?.credential).toMatchObject({ kind: 'clientCredentials', clientId: 'public' });
  expect(signIn?.credential).toMatchObject({ kind: 'personSignIn', client: { clientId: 'public', clientSecret: null } });
  function property(object: unknown, field: string): unknown {
    if (typeof object !== 'object' || object === null) throw new Error('Expected a credential object');
    return Reflect.get(object, field);
  }
  opens({ recordType: 'Party', recordId: 'bearer', field: 'token' }, { sealed: property(bearer?.credential, 'token'), value: 'bearer-value' });
  opens({ recordType: 'Party', recordId: 'client', field: 'clientSecret' }, { sealed: property(client?.credential, 'clientSecret'), value: 'client-value' });
  opens({ recordType: 'Party', recordId: 'sign-in', field: 'registrationAccessToken' }, { sealed: property(property(signIn?.credential, 'client'), 'registrationAccessToken'), value: 'registration-value' });
  opens({ recordType: 'ClientSecretDraft', recordId: 'draft', field: 'clientSecret' }, { sealed: stored.draft.clientSecret, value: 'draft-value' });
  opens({ recordType: 'PartyGrant', recordId: '["sign-in","person"]', field: 'accessToken' }, { sealed: stored.grant.accessToken, value: 'access-value' });
  opens({ recordType: 'PartyGrant', recordId: '["sign-in","person"]', field: 'refreshToken' }, { sealed: stored.grant.refreshToken, value: 'refresh-value' });
  opens({ recordType: 'A2aPushConfig', recordId: '["task","hook"]', field: 'token' }, { sealed: stored.hook.token, value: 'hook-value' });
  opens({ recordType: 'A2aPushConfig', recordId: '["task","hook"]', field: 'authentication' }, { sealed: stored.hook.authentication, value: { scheme: 'Bearer', credentials: 'authentication-value' } });
  opens({ recordType: 'SlackWorkspace', recordId: fleetId, field: 'configAccessToken' }, { sealed: stored.workspace.configAccessToken, value: 'config-access-value' });
  opens({ recordType: 'SlackWorkspace', recordId: fleetId, field: 'configRefreshToken' }, { sealed: stored.workspace.configRefreshToken, value: 'config-refresh-value' });
  opens({ recordType: 'SlackApp', recordId: 'app', field: 'clientSecret' }, { sealed: stored.app.clientSecret, value: 'slack-client-value' });
  opens({ recordType: 'SlackApp', recordId: 'app', field: 'signingSecret' }, { sealed: stored.app.signingSecret, value: 'signing-value' });
  opens({ recordType: 'SlackApp', recordId: 'app', field: 'botToken' }, { sealed: stored.app.botToken, value: 'bot-value' });
}

it('converts the full vault and preserves the committed seals when run again after restart', async () => {
  await seedVault();

  await maintenance('seal-credentials', { key: firstKey });
  const converted = await vault();
  await maintenance('seal-credentials', { key: firstKey });

  expect(await vault()).toEqual(converted);
  await expectVaultOpens(firstKey);
});

it('replaces the full vault key and preserves the new seals when run again after restart', async () => {
  await seedVault();
  await maintenance('seal-credentials', { key: firstKey });
  const original = await vault();

  await maintenance('rotate-credentials', { key: secondKey, currentKey: firstKey });
  const rotated = await vault();
  await maintenance('rotate-credentials', { key: secondKey, currentKey: firstKey });

  expect(rotated).not.toEqual(original);
  expect(await vault()).toEqual(rotated);
  await expectVaultOpens(secondKey);
});

it('rolls back every fleet when a stored credential in a later fleet cannot be opened', async () => {
  await seedVault();
  await maintenance('seal-credentials', { key: firstKey });
  const where = { fleetId_appId: { fleetId: slackFleetId, appId: 'app' } };
  const intact = await db.slackApp.findUniqueOrThrow({ where });
  await db.slackApp.update({ where, data: { signingSecret: 'damaged' } });
  const damaged = await vault();

  await expect(maintenance('rotate-credentials', { key: secondKey, currentKey: firstKey })).rejects.toMatchObject({ code: 1 });

  expect(await vault()).toEqual(damaged);
  await db.slackApp.update({ where, data: { signingSecret: intact.signingSecret } });
  await expectVaultOpens(firstKey);
});

it.each(['seal-credentials', 'rotate-credentials'])('restarts %s after its Postgres connection is terminated before commit', async (command) => {
  await seedVault();
  const isRotation = command === 'rotate-credentials';
  if (isRotation) await maintenance('seal-credentials', { key: firstKey });
  const original = await vault();
  await db.$executeRaw`
    CREATE FUNCTION interrupt_conversion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_terminate_backend(pg_backend_pid());
      RETURN NEW;
    END;
    $$
  `;
  await db.$executeRaw`
    CREATE TRIGGER interrupt_conversion BEFORE UPDATE ON slack_apps
    FOR EACH ROW EXECUTE FUNCTION interrupt_conversion()
  `;

  const target = isRotation ? secondKey : firstKey;
  const previous = isRotation ? firstKey : '';
  await expect(maintenance(command, { key: target, currentKey: previous })).rejects.toMatchObject({ code: 1 });
  expect(await vault()).toEqual(original);

  await db.$executeRaw`DROP TRIGGER interrupt_conversion ON slack_apps`;
  await maintenance(command, { key: target, currentKey: previous });

  await expectVaultOpens(target);
});
