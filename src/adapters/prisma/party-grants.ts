import { idSchema } from '@aeolus-fleet/common';

import { CLIENT_CHANGED, IDLE_REFRESH_MS, REFRESH_AHEAD_MS, type PartyGrant } from '../../core/party-grants/party-grant.js';
import type { TellSignInNeeded } from '../../core/party-grants/tell-sign-in-needed.js';
import type { PartyGrants } from '../../core/party-grants/ports.js';
import type { PrismaClient } from './client.js';
import { Prisma, type PartyGrant as PartyGrantRow } from './generated/client.js';
import { outsideCredentialFields } from './outside-credential-fields.js';

/** Prisma's code for a row a unique key already holds. */
const UNIQUE_VIOLATION = 'P2002';

/** The most grants one round of the schedule refreshes; the rest wait for the next round. */
const DUE_PER_ROUND = 100;

/** How long a change holding a grant may take: a refresh waits on the authorization server, at most its answer wait. */
const CHANGE_TIMEOUT_MS = 30_000;

function grantOf(row: PartyGrantRow, read: 'credential' | 'metadata' = 'credential'): PartyGrant {
  const fields = grantFields(row);
  return {
    fleetId: idSchema('fleet').parse(row.fleetId),
    party: row.party,
    personShipId: idSchema('ship').parse(row.personShipId),
    accountId: row.accountId,
    outsideAccount: { subject: row.subject, name: row.outsideAccountName },
    accessToken: read === 'metadata' ? '' : fields.openString('accessToken', row.accessToken),
    refreshToken: read === 'metadata' || row.refreshToken === null ? null : fields.openString('refreshToken', row.refreshToken),
    accessTokenEndsAt: row.accessTokenEndsAt,
    signedInAt: row.signedInAt,
    refreshedAt: row.refreshedAt,
    lastUsedAt: row.lastUsedAt,
    lost: row.lostAt === null || row.lostWhy === null ? null : { at: row.lostAt, why: row.lostWhy },
  };
}

/** The grant's fields a row keeps beside its key. */
function grantFields(grant: Pick<PartyGrantRow, 'fleetId' | 'party' | 'personShipId'>) {
  return outsideCredentialFields(grant.fleetId, { recordType: 'PartyGrant', recordId: JSON.stringify([grant.party, grant.personShipId]) });
}

function rowOf(grant: PartyGrant) {
  const fields = grantFields(grant);
  const { accountId, outsideAccount, accessToken, refreshToken, accessTokenEndsAt, signedInAt, refreshedAt, lastUsedAt, lost } = grant;
  return { accountId, subject: outsideAccount.subject, outsideAccountName: outsideAccount.name, accessToken: fields.seal('accessToken', accessToken), refreshToken: refreshToken === null ? null : fields.seal('refreshToken', refreshToken), accessTokenEndsAt, signedInAt, refreshedAt, lastUsedAt, lostAt: lost?.at ?? null, lostWhy: lost?.why ?? null };
}

/**
 * Each party's grants, one row per person and party: a new sign-in
 * overwrites the person's row in one statement, and the database keeps one
 * of two persons' grants naming the same outside account, by its unique key
 * on the subject (Q13). A change holds the grant's row (FOR UPDATE) until it
 * is kept, so two gateway instances refresh a grant one at a time.
 */
export function createPrismaPartyGrants(db: PrismaClient): Omit<PartyGrants, 'ofPerson' | 'ofParty'> & {
  ofPerson(fleetId: Parameters<PartyGrants['ofPerson']>[0], grant: Parameters<PartyGrants['ofPerson']>[1] & { read?: 'metadata' }): ReturnType<PartyGrants['ofPerson']>;
  ofParty(fleetId: Parameters<PartyGrants['ofParty']>[0], asked: Parameters<PartyGrants['ofParty']>[1] & { read?: 'metadata' }): ReturnType<PartyGrants['ofParty']>;
  clientChangeNoticesDue(): Promise<Parameters<TellSignInNeeded>[0][]>;
} {
  return {
    ofPerson: async (fleetId, { party, personShipId, read }) => {
      const row = await db.partyGrant.findUnique({ where: { fleetId_party_personShipId: { fleetId, party, personShipId } } });
      return row === null ? undefined : grantOf(row, read);
    },
    ofParty: async (fleetId, { party, after, limit, read }) => {
      const rows = await db.partyGrant.findMany({ where: { fleetId, party, ...(after === null ? {} : { personShipId: { gt: after } }) }, orderBy: { personShipId: 'asc' }, take: limit });
      return rows.map((row) => grantOf(row, read));
    },
    // A round's read, off every request path: one row per person, across the fleets.
    persons: async () => {
      const rows = await db.partyGrant.findMany({ distinct: ['fleetId', 'personShipId'], select: { fleetId: true, personShipId: true }, orderBy: [{ fleetId: 'asc' }, { personShipId: 'asc' }] });
      return rows.map(({ fleetId, personShipId }) => ({ fleetId: idSchema('fleet').parse(fleetId), personShipId: idSchema('ship').parse(personShipId) }));
    },
    ofPersonShip: async (fleetId, personShipId) => {
      const rows = await db.partyGrant.findMany({ where: { fleetId, personShipId } });
      return rows.map((row) => grantOf(row));
    },
    ofAccount: async (fleetId, accountId) => {
      const rows = await db.partyGrant.findMany({ where: { fleetId, accountId } });
      return rows.map((row) => grantOf(row));
    },
    ofSubject: async (fleetId, { party, subject }) => {
      const row = await db.partyGrant.findUnique({ where: { fleetId_party_subject: { fleetId, party, subject } } });
      return row === null ? undefined : grantOf(row);
    },
    usable: async (fleetId, { party, now }) => {
      const row = await db.partyGrant.findFirst({
        where: { fleetId, party, lostAt: null, OR: [{ accessTokenEndsAt: null }, { accessTokenEndsAt: { gt: now } }] },
        orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { signedInAt: 'desc' }],
      });
      return row === null ? undefined : grantOf(row);
    },
    keep: async (grant, client) => {
      const { fleetId, party, personShipId } = grant;
      const fields = rowOf(grant);
      try {
        const keepWith = (tx: Prisma.TransactionClient) => tx.partyGrant.upsert({ where: { fleetId_party_personShipId: { fleetId, party, personShipId } }, create: { fleetId, party, personShipId, ...fields }, update: fields });
        if (client === undefined) {
          await keepWith(db);
          return 'kept';
        }
        // Order a completed sign-in against replacement of its client, including the first grant of a party.
        return await db.$transaction(async (tx) => {
          const matches = await tx.$queryRaw<unknown[]>`SELECT 1 FROM parties WHERE fleet_id = ${fleetId} AND name = ${party} AND credential->>'kind' = 'personSignIn' AND credential->'client'->>'clientId' = ${client.clientId} AND credential->'client'->>'revision' IS NOT DISTINCT FROM ${client.revision ?? null} FOR SHARE`;
          if (matches.length === 0) {
            return 'clientChanged';
          }
          await keepWith(tx);
          return 'kept';
        });
      } catch (error) {
        // The key on the person is the upsert's own, so only the subject's is left to be held: another person's grant names the account.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === UNIQUE_VIOLATION) {
          return 'subjectTaken';
        }
        throw error;
      }
    },
    change: ({ fleetId, party, personShipId }, change) =>
      db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "party_grants" WHERE "fleet_id" = ${fleetId} AND "party" = ${party} AND "person_ship_id" = ${personShipId} FOR UPDATE`;
          const row = await tx.partyGrant.findUnique({ where: { fleetId_party_personShipId: { fleetId, party, personShipId } } });
          if (row === null) {
            return undefined;
          }
          const changed = await change(grantOf(row));
          await tx.partyGrant.update({ where: { fleetId_party_personShipId: { fleetId, party, personShipId } }, data: rowOf(changed) });
          return changed;
        },
        { timeout: CHANGE_TIMEOUT_MS },
      ),
    due: async ({ now }) => {
      const idleSince = new Date(now.getTime() - IDLE_REFRESH_MS);
      const rows = await db.$queryRaw<PartyGrantRow[]>`
        SELECT g.fleet_id AS "fleetId", g.party, g.person_ship_id AS "personShipId", g.account_id AS "accountId",
          g.subject, g.outside_account_name AS "outsideAccountName", g.access_token AS "accessToken",
          g.refresh_token AS "refreshToken", g.access_token_ends_at AS "accessTokenEndsAt", g.signed_in_at AS "signedInAt",
          g.refreshed_at AS "refreshedAt", g.last_used_at AS "lastUsedAt", g.lost_at AS "lostAt", g.lost_why AS "lostWhy"
        FROM party_grants g LEFT JOIN parties p ON p.fleet_id = g.fleet_id AND p.name = g.party
        WHERE g.lost_at IS NULL AND g.refresh_token IS NOT NULL AND p.credential->'client'->>'brokenAt' IS NULL
          AND (g.access_token_ends_at <= ${new Date(now.getTime() + REFRESH_AHEAD_MS)} OR COALESCE(g.refreshed_at, g.signed_in_at) < ${idleSince})
        ORDER BY g.access_token_ends_at ASC NULLS LAST LIMIT ${DUE_PER_ROUND}`;
      return rows.map((row) => grantOf(row));
    },
    clientChangeNoticesDue: async () => {
      const rows = await db.$queryRaw<{ fleetId: string; party: string; personShipId: string; at: Date }[]>`
        SELECT g.fleet_id AS "fleetId", g.party, g.person_ship_id AS "personShipId", g.lost_at AS "at"
        FROM party_grants g LEFT JOIN party_sign_in_notices n
          ON n.fleet_id = g.fleet_id AND n.party = g.party AND n.person_ship_id = g.person_ship_id
        WHERE g.lost_at IS NOT NULL AND g.lost_why = ${CLIENT_CHANGED} AND n.is_told IS DISTINCT FROM TRUE
        ORDER BY g.lost_at LIMIT ${DUE_PER_ROUND}`;
      return rows.map(({ fleetId, party, personShipId, at }) => ({
        fleetId: idSchema('fleet').parse(fleetId), party, personShipId: idSchema('ship').parse(personShipId), lost: { at, why: CLIENT_CHANGED },
      }));
    },
    markUsed: async ({ fleetId, party, personShipId }, at) => {
      await db.partyGrant.updateMany({ where: { fleetId, party, personShipId }, data: { lastUsedAt: at } });
    },
    remove: async (fleetId, { party, personShipId }) => {
      await db.partyGrant.deleteMany({ where: { fleetId, party, personShipId } });
    },
  };
}
