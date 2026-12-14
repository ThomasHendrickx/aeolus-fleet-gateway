import { idSchema, type FleetId } from '@aeolus-fleet/common';
import { z } from 'zod';

import { CLIENT_CHANGED } from '../../core/party-grants/party-grant.js';
import type { ReplaceSignInClient } from '../../core/parties/change-sign-in-client.js';
import type { Party } from '../../core/parties/party.js';
import type { PartyStore } from '../../core/parties/ports.js';
import type { ToolSwitches } from '../../core/parties/tool-switches.js';
import type { McpServerCredential, McpServerPartyCredential, SignInClient } from '../../core/vault/credential.js';
import type { Db } from './client.js';
import { Prisma } from './generated/client.js';
import { outsideCredentialFields } from './outside-credential-fields.js';

/** A credential as the vault keeps it, read back. */
const credentialSchema: z.ZodType<McpServerCredential> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('bearer'), token: z.string() }),
  z.object({ kind: z.literal('clientCredentials'), clientId: z.string(), clientSecret: z.string(), issuer: z.string(), scope: z.string().optional() }),
]);

const signInClientSchema: z.ZodType<SignInClient> = z.object({
  brokenAt: z.iso.datetime().optional(),
  revision: z.string().optional(),
  source: z.enum(['automatic', 'fixed', 'url']),
  isGatewayOwned: z.boolean(),
  tokenEndpointAuthMethod: z.enum(['none', 'client_secret_post', 'client_secret_basic']),
  revocationEndpointAuthMethods: z.array(z.string()),
  issuer: z.string(),
  authorizationEndpoint: z.string(),
  tokenEndpoint: z.string(),
  revocationEndpoint: z.string().nullable(),
  isIssuerInResponse: z.boolean(),
  clientId: z.string(),
  clientSecret: z.string().nullable(),
  registrationClientUri: z.string().nullable(),
  registrationAccessToken: z.string().nullable(),
  resource: z.string(),
  scope: z.string(),
  offeredScopes: z.array(z.string()),
});

/** An outside MCP server's credential as the vault keeps it, read back: one of the gateway's own, or the party's sign-in client (decision 0067). */
const serverCredentialSchema: z.ZodType<McpServerPartyCredential> = z.union([credentialSchema, z.object({ kind: z.literal('personSignIn'), client: signInClientSchema })]);

/** A server's credential as JSON: a sign-in client's fields are all JSON values. */
function partyFields(party: { fleetId: string; name: string }) {
  return outsideCredentialFields(party.fleetId, { recordType: 'Party', recordId: party.name });
}

function sealedClient(fields: ReturnType<typeof partyFields>, client: SignInClient): Prisma.InputJsonObject {
  return {
    ...client,
    clientSecret: client.clientSecret === null ? null : fields.seal('clientSecret', client.clientSecret),
    registrationAccessToken: client.registrationAccessToken === null ? null : fields.seal('registrationAccessToken', client.registrationAccessToken),
  };
}

function credentialAsJson(party: { fleetId: string; name: string }, credential: McpServerPartyCredential): Prisma.InputJsonObject {
  const fields = partyFields(party);
  switch (credential.kind) {
    case 'none':
      return { kind: 'none' };
    case 'bearer':
      return { ...credential, token: fields.seal('token', credential.token) };
    case 'clientCredentials':
      return { ...credential, clientSecret: fields.seal('clientSecret', credential.clientSecret) };
    case 'personSignIn':
      return { kind: credential.kind, client: sealedClient(fields, credential.client) };
  }
}

function openCredential({ row, read }: { row: Row; read: 'credential' | 'metadata' }, credential: McpServerPartyCredential): McpServerPartyCredential {
  const fields = partyFields(row);
  switch (credential.kind) {
    case 'none':
      return credential;
    case 'bearer':
      return { ...credential, token: read === 'metadata' ? '' : fields.openString('token', credential.token) };
    case 'clientCredentials':
      return { ...credential, clientSecret: read === 'metadata' ? '' : fields.openString('clientSecret', credential.clientSecret) };
    case 'personSignIn': {
      const { client } = credential;
      return { kind: credential.kind, client: {
        ...client,
        clientSecret: read === 'metadata' || client.clientSecret === null ? null : fields.openString('clientSecret', client.clientSecret),
        registrationAccessToken: read === 'metadata' || client.registrationAccessToken === null ? null : fields.openString('registrationAccessToken', client.registrationAccessToken),
      } };
    }
  }
}

/** A server's gateway URL client id, kept beside its credential so the client is found by it in one indexed read. */
function urlClientIdOf(credential: McpServerPartyCredential): string | null {
  return credential.kind === 'personSignIn' && credential.client.source === 'url' ? credential.client.clientId : null;
}

/** A server's tool switches as the vault keeps them: a JSON object of each tool's switch, or none kept yet. */
const toolSwitchesSchema = z.record(z.string(), z.boolean()).nullable();

function toolSwitchesOf(row: unknown): ToolSwitches | null {
  const kept = toolSwitchesSchema.parse(row);
  return kept === null ? null : new Map(Object.entries(kept));
}

function asJson(switches: ToolSwitches): Prisma.InputJsonObject {
  return Object.fromEntries(switches);
}

interface Row {
  fleetId: string;
  name: string;
  kind: string;
  url: string | null;
  credential: unknown;
  concurrencyLimit: number | null;
  toolSwitches: unknown;
  displayName: string | null;
  clientId: string | null;
  bearerHash: string | null;
  isRepeatable: boolean | null;
  state: string;
  proxyShipId: string | null;
  secret: string | null;
  crewToken: string | null;
  requestId: string;
  requestHash: string;
  approvedAt: Date;
}

const kindSchema = z.enum(['mcpServer', 'mcpClient', 'a2aClient', 'a2aAgent']);

function partyOf(row: Row, read: 'credential' | 'metadata' = 'credential'): Party {
  const base = {
    fleetId: idSchema('fleet').parse(row.fleetId),
    name: row.name,
    state: z.enum(['commissioning', 'awaitingCrew', 'crewed']).parse(row.state),
    proxyShipId: row.proxyShipId === null ? null : idSchema('ship').parse(row.proxyShipId),
    secret: row.secret,
    crewToken: row.crewToken,
    requestId: row.requestId,
    requestHash: row.requestHash,
    approvedAt: row.approvedAt,
  };
  const kind = kindSchema.parse(row.kind);
  switch (kind) {
    case 'mcpServer':
      return { ...base, kind, url: z.string().parse(row.url), credential: openCredential({ row, read }, serverCredentialSchema.parse(row.credential)), concurrencyLimit: z.int().parse(row.concurrencyLimit), toolSwitches: toolSwitchesOf(row.toolSwitches), displayName: row.displayName };
    case 'mcpClient':
      return { ...base, kind, clientId: z.string().parse(row.clientId) };
    case 'a2aClient':
      return { ...base, kind, bearerHash: row.bearerHash };
    case 'a2aAgent':
      return { ...base, kind, cardUrl: z.string().parse(row.url), credential: credentialSchema.parse(openCredential({ row, read }, credentialSchema.parse(row.credential))), concurrencyLimit: z.int().parse(row.concurrencyLimit), isRepeatable: z.boolean().parse(row.isRepeatable) };
  }
}

/** The columns only some kinds of party fill; the others leave them empty. An A2A agent's card address is its url. */
function outsideColumnsOf(party: Party) {
  switch (party.kind) {
    case 'mcpServer':
      return { url: party.url, credential: credentialAsJson(party, party.credential), concurrencyLimit: party.concurrencyLimit, clientId: null, bearerHash: null, isRepeatable: null, urlClientId: urlClientIdOf(party.credential) };
    case 'mcpClient':
      return { url: null, credential: Prisma.DbNull, concurrencyLimit: null, clientId: party.clientId, bearerHash: null, isRepeatable: null, urlClientId: null };
    case 'a2aClient':
      return { url: null, credential: Prisma.DbNull, concurrencyLimit: null, clientId: null, bearerHash: party.bearerHash, isRepeatable: null, urlClientId: null };
    case 'a2aAgent':
      return { url: party.cardUrl, credential: credentialAsJson(party, party.credential), concurrencyLimit: party.concurrencyLimit, clientId: null, bearerHash: null, isRepeatable: party.isRepeatable, urlClientId: null };
  }
}

/** The parties, one row per fleet and name, each with its vault; and every crewed one, whose calls the gateway takes from its start. */
export function createPrismaPartyStore(db: Db): PartyStore & { crewed(): Promise<Party[]>; findMetadata(fleetId: FleetId, name: string): Promise<Party | undefined>; list(fleetId: FleetId, read?: 'metadata'): Promise<Party[]>; replaceSignInClient: ReplaceSignInClient; countActiveGrants(fleetId: FleetId, party: string): Promise<number>; markClientBroken(input: { fleetId: FleetId; name: string; client: SignInClient; at: Date }): Promise<void> } {
  return {
    crewed: async () => (await db.party.findMany({ where: { state: 'crewed' }, orderBy: [{ fleetId: 'asc' }, { name: 'asc' }] })).map((row) => partyOf(row, 'metadata')),
    find: async (fleetId, name) => {
      const row = await db.party.findUnique({ where: { fleetId_name: { fleetId, name } } });
      return row ? partyOf(row) : undefined;
    },
    findMetadata: async (fleetId, name) => {
      const row = await db.party.findUnique({ where: { fleetId_name: { fleetId, name } } });
      return row ? partyOf(row, 'metadata') : undefined;
    },
    findByClient: async (fleetId, clientId) => {
      const row = await db.party.findUnique({ where: { fleetId_clientId: { fleetId, clientId } } });
      return row ? partyOf(row) : undefined;
    },
    findByBearer: async (bearerHash) => {
      const row = await db.party.findUnique({ where: { bearerHash } });
      return row ? partyOf(row) : undefined;
    },
    findByUrlClient: async (urlClientId) => {
      const row = await db.party.findUnique({ where: { urlClientId } });
      return row ? partyOf(row, 'metadata') : undefined;
    },
    list: async (fleetId, read?: 'metadata') => (await db.party.findMany({ where: { fleetId }, orderBy: { name: 'asc' } })).map((row) => partyOf(row, read)),
    save: async (party) => {
      const columns = {
        kind: party.kind,
        ...outsideColumnsOf(party),
        state: party.state,
        proxyShipId: party.proxyShipId,
        secret: party.secret,
        crewToken: party.crewToken,
        requestId: party.requestId,
        requestHash: party.requestHash,
        approvedAt: party.approvedAt,
      };
      // A server's tool switches are written only with the party itself: switchTools alone changes them after, so a save of a party read earlier undoes no switch.
      const toolSwitches = party.kind === 'mcpServer' && party.toolSwitches !== null ? asJson(party.toolSwitches) : Prisma.DbNull;
      await db.party.upsert({ where: { fleetId_name: { fleetId: party.fleetId, name: party.name } }, create: { fleetId: party.fleetId, name: party.name, ...columns, toolSwitches }, update: columns });
    },
    // One statement, so two switches at once both stay: the row's lock orders them, and each merges into the switches the other kept.
    switchTools: async ({ fleetId, name }, { listed, switched }) => {
      const everyListedOn = JSON.stringify(Object.fromEntries(listed.map((tool) => [tool, true])));
      await db.$executeRaw`UPDATE "parties" SET "tool_switches" = COALESCE("tool_switches", ${everyListedOn}::jsonb) || ${JSON.stringify(asJson(switched))}::jsonb WHERE "fleet_id" = ${fleetId} AND "name" = ${name} AND "kind" = 'mcpServer'`;
    },
    remove: async (fleetId, name) => {
      // One transaction: a party added again under the name finds no notice of the earlier one.
      await db.$transaction([db.party.deleteMany({ where: { fleetId, name } }), db.partySignInNotice.deleteMany({ where: { fleetId, party: name } })]);
    },
    countActiveGrants: (fleetId, party) => db.partyGrant.count({ where: { fleetId, party, lostAt: null } }),
    replaceSignInClient: async ({ fleetId, name, requestId, previous, client, at }) => {
      // Updating the client and ending its old grants form one transaction.
      return db.$transaction(async (tx) => {
        const updated = await tx.$executeRaw`UPDATE parties SET credential = jsonb_set(jsonb_set(credential, '{client}', ${JSON.stringify(sealedClient(partyFields({ fleetId, name }), client))}::jsonb), '{client,scope}', credential->'client'->'scope'), url_client_id = NULL WHERE fleet_id = ${fleetId} AND name = ${name} AND request_id = ${requestId} AND credential->>'kind' = 'personSignIn' AND credential->'client'->>'revision' IS NOT DISTINCT FROM ${previous.revision ?? null}`;
        if (updated !== 1) {
          return null;
        }
        if (previous.clientId === client.clientId) {
          return { ended: [] };
        }
        const ended = await tx.partyGrant.updateManyAndReturn({ where: { fleetId, party: name, lostAt: null }, data: { lostAt: at, lostWhy: CLIENT_CHANGED }, select: { personShipId: true } });
        return { ended: ended.map(({ personShipId }) => idSchema('ship').parse(personShipId)) };
      });
    },
    async markClientBroken({ fleetId, name, client, at }) {
      await db.$executeRaw`UPDATE parties SET credential = jsonb_set(credential, '{client,brokenAt}', to_jsonb(${at.toISOString()}::text)) WHERE fleet_id = ${fleetId} AND name = ${name} AND credential->>'kind' = 'personSignIn' AND credential->'client'->>'clientId' = ${client.clientId} AND credential->'client'->>'revision' IS NOT DISTINCT FROM ${client.revision ?? null} AND credential->'client'->>'brokenAt' IS NULL`;
    },
    keepSignInScope: async ({ fleetId, name }, { requestId, clientId, scope }) => {
      // One change to the client's scope alone, so a change made meanwhile to any other field of the party stays; a party replaced since it was read keeps its own.
      const changed = await db.$executeRaw`UPDATE parties SET credential = jsonb_set(credential, '{client,scope}', to_jsonb(${scope}::text)) WHERE fleet_id = ${fleetId} AND name = ${name} AND request_id = ${requestId} AND credential->>'kind' = 'personSignIn' AND credential->'client'->>'clientId' = ${clientId}`;
      return changed === 1;
    },
    keepDisplayName: async ({ fleetId, name }, displayName) => {
      await db.party.updateMany({ where: { fleetId, name, kind: 'mcpServer' }, data: { displayName } });
    },
  };
}
