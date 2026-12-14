import type { FleetId } from '@aeolus-fleet/common';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createPrismaClientSecretDrafts } from '../src/adapters/prisma/client-secret-drafts.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaFleetForgetter } from '../src/adapters/prisma/fleet-forgetter.js';
import { migratedDatabase } from './support/database.js';

// A supplied client's secret, kept on the gateway between the client and
// owner steps of adding a server; the browser holds only its id
// (oauth-fixed-clients Q1).

const ACME: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const LABS: FleetId = 'flt_01m4ajt7abh4rypkmdnjene67g';
const AT = new Date('2026-12-13T10:00:00.000Z');
const LATER = new Date('2026-12-13T10:30:00.000Z');
const DRAFT = { fleetId: ACME, url: 'https://calendarmcp.googleapis.com/mcp/v1', clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-a-client-secret', expiresAt: LATER };

let prisma: PrismaClient;

beforeAll(async () => {
  prisma = createPrismaClient(await migratedDatabase(inject('postgresUrl')));
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("supplied client secret drafts in the gateway's database", () => {
  it('stores the client secret sealed', async () => {
    const id = await createPrismaClientSecretDrafts(prisma).keep(DRAFT, AT);
    const stored = await prisma.clientSecretDraft.findUniqueOrThrow({ where: { fleetId_draftId: { fleetId: ACME, draftId: id } } });
    expect(stored.clientSecret.includes(DRAFT.clientSecret)).toBe(false);
  });

  it('finds a draft by an unguessable id in its own fleet only, until it expires', async () => {
    const drafts = createPrismaClientSecretDrafts(prisma);

    const [one, two] = await Promise.all([drafts.keep(DRAFT, AT), drafts.keep(DRAFT, AT)]);

    expect({ isDistinct: one !== two, isLong: one.length >= 43, hasNoSecret: !one.includes(DRAFT.clientSecret) }).toEqual({ isDistinct: true, isLong: true, hasNoSecret: true });
    await expect(drafts.find(ACME, { draftId: one, at: AT })).resolves.toEqual(DRAFT);
    await expect(drafts.find(LABS, { draftId: one, at: AT })).resolves.toBeUndefined();
    await expect(drafts.find(ACME, { draftId: one, at: LATER })).resolves.toBeUndefined();
  });

  it('ends a draft once the server is added', async () => {
    const drafts = createPrismaClientSecretDrafts(prisma);
    const id = await drafts.keep(DRAFT, AT);

    await drafts.end(LABS, id);
    await expect(drafts.find(ACME, { draftId: id, at: AT })).resolves.toEqual(DRAFT);
    await drafts.end(ACME, id);
    await expect(drafts.find(ACME, { draftId: id, at: AT })).resolves.toBeUndefined();
  });

  it('removes expired drafts when it keeps another', async () => {
    const drafts = createPrismaClientSecretDrafts(prisma);
    await drafts.keep({ ...DRAFT, expiresAt: AT }, AT);

    await drafts.keep({ ...DRAFT, expiresAt: new Date(LATER.getTime() + 1) }, LATER);

    await expect(prisma.clientSecretDraft.count({ where: { expiresAt: { lte: LATER } } })).resolves.toBe(0);
  });

  it("forgets a forgotten fleet's drafts", async () => {
    const drafts = createPrismaClientSecretDrafts(prisma);
    const id = await drafts.keep(DRAFT, AT);

    await createPrismaFleetForgetter(prisma).forget(ACME);

    await expect(drafts.find(ACME, { draftId: id, at: AT })).resolves.toBeUndefined();
  });
});
