import type { FleetId } from '@aeolus-fleet/common';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaFleetForgetter } from '../src/adapters/prisma/fleet-forgetter.js';
import { createPrismaPartyStore } from '../src/adapters/prisma/party-store.js';
import { createPrismaPartyGrants } from '../src/adapters/prisma/party-grants.js';
import { createPrismaSignInNotices } from '../src/adapters/prisma/sign-in-notices.js';
import { migratedDatabase } from './support/database.js';
import type { PartyGrant } from '../src/core/party-grants/party-grant.js';
import { ATTIO_CLIENT, JORIS_SHIP_ID, MATHILDE_SHIP_ID, aPartyGrant, anAttioParty } from './support/party-grant-fakes.js';

// Each person's grant of a party where each person signs in (decision
// 0067), in the gateway's database: one per person and party, one per
// outside account and party, a new sign-in in place of the earlier one; and
// the notices that told a person a call needed their sign-in.

const ACME: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const LABS: FleetId = 'flt_01m4ajt7abh4rypkmdnjene67g';
const NOW = new Date('2026-10-28T14:30:00.000Z');
/** How long each change holds the grant: long enough that the two overlap. */
const CHANGE_WAIT_MS = 200;

let databaseUrl: string;
let prisma: PrismaClient;

beforeAll(async () => {
  databaseUrl = await migratedDatabase(inject('postgresUrl'));
  prisma = createPrismaClient(databaseUrl);
});

beforeEach(async () => {
  await prisma.partyGrant.deleteMany({});
  await prisma.partySignInNotice.deleteMany({});
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the party grants in the gateway's database", () => {
  it('seals party client and grant secrets', async () => {
    const party = anAttioParty({ fleetId: ACME });
    await createPrismaPartyStore(prisma).save(party);
    const grant = aPartyGrant({ fleetId: ACME });
    await createPrismaPartyGrants(prisma).keep(grant);
    const stored = await prisma.partyGrant.findFirstOrThrow({ where: { fleetId: ACME, party: grant.party } });
    expect(stored.accessToken === grant.accessToken).toBe(false);
    expect(stored.refreshToken === grant.refreshToken).toBe(false);
    const client = await prisma.party.findFirstOrThrow({ where: { fleetId: ACME, name: party.name } });
    expect(JSON.stringify(client.credential).includes(ATTIO_CLIENT.clientSecret ?? '')).toBe(false);
  });

  it('reads status and preserves the grant when the gateway cannot open it', async () => {
    const parties = createPrismaPartyStore(prisma);
    const grants = createPrismaPartyGrants(prisma);
    const party = anAttioParty({ fleetId: ACME });
    const grant = aPartyGrant({ fleetId: ACME });
    await parties.save(party);
    await grants.keep(grant);
    const key = { fleetId_party_personShipId: { fleetId: ACME, party: grant.party, personShipId: grant.personShipId } };
    const stored = await prisma.partyGrant.findUniqueOrThrow({ where: key });
    vi.stubEnv('GATEWAY_CREDENTIAL_KEY', Buffer.alloc(32, 4).toString('base64url'));
    try {
      await expect(parties.findMetadata(ACME, party.name)).resolves.toMatchObject({ name: party.name, credential: { kind: 'personSignIn' } });
      await expect(grants.ofPerson(ACME, { ...grant, read: 'metadata' })).resolves.toMatchObject({ lost: null, outsideAccount: grant.outsideAccount });
      await expect(grants.change(grant, () => Promise.reject(new Error('Refresh should not run')))).rejects.toThrow('Gateway credential field could not be opened');
      await expect(prisma.partyGrant.findUniqueOrThrow({ where: key })).resolves.toEqual(stored);
      vi.stubEnv('GATEWAY_CREDENTIAL_KEY', undefined);
      await expect(grants.keep({ ...grant, accessToken: 'replacement' })).rejects.toThrow('Gateway credential key is unavailable');
      await expect(prisma.partyGrant.findUniqueOrThrow({ where: key })).resolves.toEqual(stored);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps a grant, found by its person and by its outside account, in its fleet only', async () => {
    const grants = createPrismaPartyGrants(prisma);

    await expect(grants.keep(aPartyGrant({ fleetId: ACME }))).resolves.toBe('kept');

    await expect(
      Promise.all([grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID }), grants.ofSubject(ACME, { party: 'attio', subject: 'sub-1' }), grants.ofPerson(LABS, { party: 'attio', personShipId: MATHILDE_SHIP_ID })]),
    ).resolves.toEqual([aPartyGrant({ fleetId: ACME }), aPartyGrant({ fleetId: ACME }), undefined]);
  });

  it("keeps a person's new grant in place of their earlier one", async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME }));

    await grants.keep(aPartyGrant({ fleetId: ACME, accessToken: 'access-again', outsideAccount: { subject: 'sub-2', name: null } }));

    await expect(grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toEqual(aPartyGrant({ fleetId: ACME, accessToken: 'access-again', outsideAccount: { subject: 'sub-2', name: null } }));
    await expect(prisma.partyGrant.count()).resolves.toBe(1);
  });

  it("keeps no second person's grant naming the same outside account, two at once keeping one", async () => {
    const grants = createPrismaPartyGrants(prisma);

    const kept = await Promise.all([grants.keep(aPartyGrant({ fleetId: ACME })), grants.keep(aPartyGrant({ fleetId: ACME, personShipId: JORIS_SHIP_ID, accountId: 'acc-joris' }))]);

    expect(kept.sort()).toEqual(['kept', 'subjectTaken']);
    await expect(prisma.partyGrant.count()).resolves.toBe(1);
  });

  it("answers a party's grants by person ship, after the one named, at most as many as asked, in its fleet only", async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME }));
    await grants.keep(aPartyGrant({ fleetId: ACME, personShipId: JORIS_SHIP_ID, accountId: 'acc-joris', outsideAccount: { subject: 'sub-2', name: null } }));
    await grants.keep(aPartyGrant({ fleetId: ACME, party: 'linear' }));
    await grants.keep(aPartyGrant({ fleetId: LABS }));

    const pages = await Promise.all([grants.ofParty(ACME, { party: 'attio', after: null, limit: 1 }), grants.ofParty(ACME, { party: 'attio', after: JORIS_SHIP_ID, limit: 2 })]);

    expect(pages.map((page) => page.map(({ fleetId, party, personShipId }) => ({ fleetId, party, personShipId })))).toEqual([
      [{ fleetId: ACME, party: 'attio', personShipId: JORIS_SHIP_ID }],
      [{ fleetId: ACME, party: 'attio', personShipId: MATHILDE_SHIP_ID }],
    ]);
  });

  it("answers every grant of an account, in its fleet only", async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME }));
    await grants.keep(aPartyGrant({ fleetId: ACME, party: 'linear' }));
    await grants.keep(aPartyGrant({ fleetId: ACME, personShipId: JORIS_SHIP_ID, accountId: 'acc-joris', outsideAccount: { subject: 'sub-2', name: null } }));
    await grants.keep(aPartyGrant({ fleetId: LABS }));

    const held = await grants.ofAccount(ACME, 'acc-mathilde');

    expect(held.map(({ fleetId, party, accountId }) => ({ fleetId, party, accountId })).sort((one, other) => one.party.localeCompare(other.party))).toEqual([
      { fleetId: ACME, party: 'attio', accountId: 'acc-mathilde' },
      { fleetId: ACME, party: 'linear', accountId: 'acc-mathilde' },
    ]);
  });

  it('answers every person holding a grant, in every fleet, each once, and the grants of one person', async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME }));
    await grants.keep(aPartyGrant({ fleetId: ACME, party: 'linear' }));
    await grants.keep(aPartyGrant({ fleetId: ACME, personShipId: JORIS_SHIP_ID, accountId: 'acc-joris', outsideAccount: { subject: 'sub-2', name: null } }));
    await grants.keep(aPartyGrant({ fleetId: LABS }));

    const [persons, ofMathilde] = await Promise.all([grants.persons(), grants.ofPersonShip(ACME, MATHILDE_SHIP_ID)]);

    expect({ persons, ofMathilde: ofMathilde.map(({ fleetId, party }) => ({ fleetId, party })).sort((one, other) => one.party.localeCompare(other.party)) }).toEqual({
      persons: [
        { fleetId: ACME, personShipId: JORIS_SHIP_ID },
        { fleetId: ACME, personShipId: MATHILDE_SHIP_ID },
        { fleetId: LABS, personShipId: MATHILDE_SHIP_ID },
      ],
      ofMathilde: [
        { fleetId: ACME, party: 'attio' },
        { fleetId: ACME, party: 'linear' },
      ],
    });
  });

  it('keeps two persons whose server gave no outside account', async () => {
    const grants = createPrismaPartyGrants(prisma);
    const unnamed = { subject: null, name: null };

    await grants.keep(aPartyGrant({ fleetId: ACME, outsideAccount: unnamed }));

    await expect(grants.keep(aPartyGrant({ fleetId: ACME, personShipId: JORIS_SHIP_ID, accountId: 'acc-joris', outsideAccount: unnamed }))).resolves.toBe('kept');
  });

  it('answers a usable grant, the most recently used first, then the most recently signed in, never one whose access token ended', async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME, accessToken: 'used-long-ago', lastUsedAt: new Date('2026-10-20T09:00:00.000Z') }));
    await grants.keep(aPartyGrant({ fleetId: ACME, personShipId: JORIS_SHIP_ID, accountId: 'acc-joris', outsideAccount: { subject: 'sub-2', name: null }, accessToken: 'used-lately', lastUsedAt: new Date('2026-10-28T09:00:00.000Z'), accessTokenEndsAt: NOW }));
    await grants.keep(aPartyGrant({ fleetId: ACME, personShipId: 'shp_01m3tbfspe96yf1rnr4ank9chr', accountId: 'acc-charlotte', outsideAccount: { subject: 'sub-3', name: null }, accessToken: 'never-used', signedInAt: new Date('2026-10-28T14:20:00.000Z') }));

    await expect(grants.usable(ACME, { party: 'attio', now: NOW })).resolves.toMatchObject({ accessToken: 'used-long-ago' });
    await expect(grants.usable(LABS, { party: 'attio', now: NOW })).resolves.toBeUndefined();
  });

  it('answers no lost grant as usable (Q5)', async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME, accessTokenEndsAt: null, lost: { at: NOW, why: 'invalid_grant' } }));

    await expect(grants.usable(ACME, { party: 'attio', now: NOW })).resolves.toBeUndefined();
  });

  it('keeps a lost grant with when and why, and a new sign-in in its place as not lost', async () => {
    const grants = createPrismaPartyGrants(prisma);
    const lost = aPartyGrant({ fleetId: ACME, lost: { at: NOW, why: 'invalid_grant: the refresh token is revoked' } });
    await grants.keep(lost);

    await expect(grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toEqual(lost);
    await grants.keep(aPartyGrant({ fleetId: ACME, accessToken: 'access-again' }));
    await expect(grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toEqual(aPartyGrant({ fleetId: ACME, accessToken: 'access-again' }));
  });

  it('answers the grants due for a refresh in every fleet: idle for longer than a day, or near their end, never a lost one or one without a refresh token (Q7)', async () => {
    const grants = createPrismaPartyGrants(prisma);
    const later = new Date('2026-10-29T20:00:00.000Z');
    const at = new Date('2026-10-29T14:01:00.000Z');
    const person = (n: number) => ({ personShipId: `shp_01m3tbfspe96yf1rnr4ank9p0${String(n)}` as const, accountId: `acc-${String(n)}`, outsideAccount: { subject: `sub-${String(n)}`, name: null } });
    await grants.keep(aPartyGrant({ fleetId: ACME, ...person(1), accessToken: 'idle-since-sign-in', accessTokenEndsAt: later }));
    await grants.keep(aPartyGrant({ fleetId: LABS, ...person(2), accessToken: 'idle-since-refresh', accessTokenEndsAt: null, refreshedAt: new Date('2026-10-28T14:00:00.000Z') }));
    await grants.keep(aPartyGrant({ fleetId: ACME, ...person(3), accessToken: 'near-its-end', accessTokenEndsAt: new Date('2026-10-29T14:10:00.000Z'), refreshedAt: new Date('2026-10-29T13:10:00.000Z') }));
    await grants.keep(aPartyGrant({ fleetId: ACME, ...person(4), accessToken: 'refreshed-lately', accessTokenEndsAt: later, refreshedAt: new Date('2026-10-29T09:00:00.000Z') }));
    await grants.keep(aPartyGrant({ fleetId: ACME, ...person(5), accessToken: 'signed-in-lately', accessTokenEndsAt: later, signedInAt: new Date('2026-10-28T14:02:00.000Z') }));
    await grants.keep(aPartyGrant({ fleetId: ACME, ...person(6), accessToken: 'lost', lost: { at: NOW, why: 'invalid_grant' } }));
    await grants.keep(aPartyGrant({ fleetId: ACME, ...person(7), accessToken: 'no-refresh-token', refreshToken: null }));

    const due = await grants.due({ now: at });

    expect(due.map(({ accessToken }) => accessToken).sort()).toEqual(['idle-since-refresh', 'idle-since-sign-in', 'near-its-end']);
  });

  it('keeps when a grant was last refreshed', async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME }));

    await grants.change(aPartyGrant({ fleetId: ACME }), (held) => Promise.resolve({ ...held, refreshedAt: NOW }));

    await expect(grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toEqual(aPartyGrant({ fleetId: ACME, refreshedAt: NOW }));
  });

  it("removes a person's grant", async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME }));

    await grants.remove(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID });

    await expect(grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toBeUndefined();
  });

  it('keeps the grant a change answers', async () => {
    const grants = createPrismaPartyGrants(prisma);
    await grants.keep(aPartyGrant({ fleetId: ACME }));
    const refreshed = aPartyGrant({ fleetId: ACME, accessToken: 'access-2', refreshToken: 'refresh-2', accessTokenEndsAt: new Date('2026-10-28T16:00:00.000Z') });

    await expect(grants.change(aPartyGrant({ fleetId: ACME }), () => Promise.resolve(refreshed))).resolves.toEqual(refreshed);

    await expect(grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toEqual(refreshed);
  });

  it('changes nothing and answers none for a person who holds no grant of the party', async () => {
    const grants = createPrismaPartyGrants(prisma);

    await expect(grants.change(aPartyGrant({ fleetId: ACME }), () => Promise.resolve(aPartyGrant({ fleetId: ACME })))).resolves.toBeUndefined();

    await expect(grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toBeUndefined();
  });

  it('runs one change at a time on a grant, also from two gateway instances: the second reads what the first kept', async () => {
    const other = createPrismaClient(databaseUrl);
    const [one, two] = [createPrismaPartyGrants(prisma), createPrismaPartyGrants(other)];
    await one.keep(aPartyGrant({ fleetId: ACME, accessToken: 'access-0' }));
    const seen = new Array<string>();
    const next = async (held: PartyGrant) => {
      seen.push(held.accessToken);
      await new Promise((resolve) => setTimeout(resolve, CHANGE_WAIT_MS));
      return { ...held, accessToken: `access-${String(seen.length)}` };
    };

    await Promise.all([one.change(aPartyGrant({ fleetId: ACME }), next), two.change(aPartyGrant({ fleetId: ACME }), next)]);
    await other.$disconnect();

    expect(seen).toEqual(['access-0', 'access-1']);
    await expect(one.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID })).resolves.toMatchObject({ accessToken: 'access-2' });
  });

  it('sets when a grant last served a call, in its fleet only', async () => {
    const grants = createPrismaPartyGrants(prisma);
    await Promise.all([grants.keep(aPartyGrant({ fleetId: ACME })), grants.keep(aPartyGrant({ fleetId: LABS }))]);

    await grants.markUsed({ fleetId: ACME, party: 'attio', personShipId: MATHILDE_SHIP_ID }, NOW);

    await expect(Promise.all([grants.ofPerson(ACME, { party: 'attio', personShipId: MATHILDE_SHIP_ID }), grants.ofPerson(LABS, { party: 'attio', personShipId: MATHILDE_SHIP_ID })])).resolves.toEqual([
      aPartyGrant({ fleetId: ACME, lastUsedAt: NOW }),
      aPartyGrant({ fleetId: LABS }),
    ]);
  });

  it("forgets a forgotten fleet's grants", async () => {
    await createPrismaPartyGrants(prisma).keep(aPartyGrant({ fleetId: ACME }));

    await createPrismaFleetForgetter(prisma).forget(ACME);

    await expect(prisma.partyGrant.count({ where: { fleetId: ACME } })).resolves.toBe(0);
  });
});

describe("the notices of a missing sign-in in the gateway's database (Q6)", () => {
  const joris = { party: 'attio', personShipId: JORIS_SHIP_ID };
  /** The message of the step the gateway's ship sent Joris, asking him to sign in. */
  const STEP_MESSAGE_ID = 'msg_01m3tbfspe96yf1rnr4ank0stp';

  it('opens one notice per person and party, the first id kept when two calls open it at once', async () => {
    const notices = createPrismaSignInNotices(prisma);

    const opened = await Promise.all([notices.open(ACME, { ...joris, noticeId: 'notice-1' }), notices.open(ACME, { ...joris, noticeId: 'notice-2' })]);

    expect(new Set(opened.map(({ noticeId }) => noticeId)).size).toBe(1);
    await expect(prisma.partySignInNotice.count()).resolves.toBe(1);
  });

  it('keeps a notice told until a sign-in closes it, in its fleet only', async () => {
    const notices = createPrismaSignInNotices(prisma);
    await notices.open(ACME, { ...joris, noticeId: 'notice-1' });

    await notices.markTold(ACME, { ...joris, stepMessageId: STEP_MESSAGE_ID });

    await expect(Promise.all([notices.open(ACME, { ...joris, noticeId: 'notice-2' }), notices.open(LABS, { ...joris, noticeId: 'notice-3' })])).resolves.toEqual([
      { noticeId: 'notice-1', isTold: true, stepMessageId: STEP_MESSAGE_ID },
      { noticeId: 'notice-3', isTold: false, stepMessageId: null },
    ]);
  });

  it('answers the notice a sign-in closes, with the message of the step that told the person, and none when none was open (Bridge, CC14)', async () => {
    const notices = createPrismaSignInNotices(prisma);
    await notices.open(ACME, { ...joris, noticeId: 'notice-1' });
    await notices.markTold(ACME, { ...joris, stepMessageId: STEP_MESSAGE_ID });

    const closed = [await notices.close(ACME, joris), await notices.close(ACME, joris)];

    expect(closed).toEqual([{ noticeId: 'notice-1', isTold: true, stepMessageId: STEP_MESSAGE_ID }, undefined]);
  });

  it('opens a new notice after a sign-in closed the told one', async () => {
    const notices = createPrismaSignInNotices(prisma);
    await notices.open(ACME, { ...joris, noticeId: 'notice-1' });
    await notices.markTold(ACME, { ...joris, stepMessageId: STEP_MESSAGE_ID });

    await notices.close(ACME, joris);

    await expect(notices.open(ACME, { ...joris, noticeId: 'notice-2' })).resolves.toEqual({ noticeId: 'notice-2', isTold: false, stepMessageId: null });
  });

  it("forgets a forgotten fleet's notices", async () => {
    await createPrismaSignInNotices(prisma).open(ACME, { ...joris, noticeId: 'notice-1' });

    await createPrismaFleetForgetter(prisma).forget(ACME);

    await expect(prisma.partySignInNotice.count({ where: { fleetId: ACME } })).resolves.toBe(0);
  });
});

describe('changing an added server’s OAuth client in Postgres', () => {
  it('clears the broken state, keeps same-id grants and ends every active grant for another id', async () => {
    const parties = createPrismaPartyStore(prisma);
    const grants = createPrismaPartyGrants(prisma);
    const current = anAttioParty({ fleetId: ACME, credential: { kind: 'personSignIn', client: ATTIO_CLIENT } });
    await parties.save(current);
    await grants.keep(aPartyGrant({ fleetId: ACME }));
    await grants.keep(aPartyGrant({ fleetId: ACME, personShipId: JORIS_SHIP_ID, outsideAccount: { subject: 'sub-2', name: null } }));
    await grants.keep(aPartyGrant({ fleetId: LABS }));

    await parties.markClientBroken({ fleetId: ACME, name: current.name, client: ATTIO_CLIENT, at: NOW });
    await expect(parties.find(ACME, current.name)).resolves.toMatchObject({ credential: { client: { brokenAt: NOW.toISOString() } } });
    await expect(grants.due({ now: new Date('2026-10-29T04:30:00.000Z') })).resolves.toEqual([aPartyGrant({ fleetId: LABS })]);

    const sameId = { ...ATTIO_CLIENT, revision: 'new-secret', clientSecret: 'replacement-secret' };
    const change = { fleetId: ACME, name: current.name, requestId: current.requestId, at: NOW };
    await expect(parties.replaceSignInClient({ ...change, previous: ATTIO_CLIENT, client: sameId })).resolves.toEqual({ ended: [] });
    await parties.markClientBroken({ fleetId: ACME, name: current.name, client: ATTIO_CLIENT, at: NOW });
    const repaired = await parties.find(ACME, current.name);
    expect(repaired?.kind === 'mcpServer' && repaired.credential.kind === 'personSignIn' && repaired.credential.client.brokenAt).toBeUndefined();
    await expect(parties.countActiveGrants(ACME, current.name)).resolves.toBe(2);

    const otherId = { ...sameId, revision: 'new-id', clientId: 'replacement-client-id' };
    const replaced = await parties.replaceSignInClient({ ...change, previous: sameId, client: otherId });
    expect(new Set(replaced?.ended)).toEqual(new Set([JORIS_SHIP_ID, MATHILDE_SHIP_ID]));
    await expect(grants.keep(aPartyGrant({ fleetId: ACME }), sameId)).resolves.toBe('clientChanged');
    await expect(parties.countActiveGrants(ACME, current.name)).resolves.toBe(0);
    await expect(parties.countActiveGrants(LABS, current.name)).resolves.toBe(1);
    expect(await grants.clientChangeNoticesDue()).toHaveLength(2);
  });
});
