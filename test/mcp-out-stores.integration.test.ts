import type { FleetId } from '@aeolus-fleet/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { lookupShip } from './support/ship.js';
import { createRestFleetDoor } from '../src/adapters/fleet/rest-fleet-door.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaFleetForgetter } from '../src/adapters/prisma/fleet-forgetter.js';
import { createHandCall } from '../src/core/mcp-out/hand-call.js';
import { createPrismaCalls } from '../src/adapters/prisma/calls.js';
import { createPrismaToolMarks } from '../src/adapters/prisma/tool-marks.js';
import { statementOf } from '../src/core/mcp-out/statement.js';
import { NO_SCOPE_REQUIREMENTS } from '../src/core/parties/scope-requirements.js';
import { commission, register, signIn } from './support/argo.js';
import { aPushedDelivery, fakeMcpServers, fakeProxyShipCrew, memoryToolMarks } from './support/mcp-out-fakes.js';
import { anAttioParty } from './support/party-grant-fakes.js';
import { memoryPartyStore, memoryScopeRequirements } from './support/party-fakes.js';
import { migratedDatabase } from './support/database.js';
import { startFleetServer, type FleetServer } from './support/fleet-server.js';

const FLEET: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const OTHER_FLEET: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8zz';

describe("a proxy ship's statement, stated through the fleet's REST API", () => {
  let fleet: FleetServer;

  beforeEach(async () => {
    fleet = await startFleetServer(inject('postgresUrl'));
  });

  afterEach(async () => {
    await fleet.stop();
  });

  it("is what lookup shows of the proxy ship: its server's tools as capabilities", async () => {
    const cookie = await signIn(fleet);
    const proxy = await register(fleet, await commission(fleet, { cookie, ship: { name: 'crm', type: 'mcp-server', kind: 'app' } }));
    const caller = await register(fleet, await commission(fleet, { cookie, ship: { name: 'agent', type: 'agent', scopes: ['messages:send'] } }));
    const statement = statementOf({ partyName: 'crm', tools: [{ name: 'list_deals', title: 'List deals', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }], repeatable: new Set(['list_deals']), timing: { waitMs: 10_000, deadlineMs: 300_000 }, requirements: NO_SCOPE_REQUIREMENTS });

    await expect(createRestFleetDoor(fleet.url).setStatement(proxy, statement)).resolves.toEqual({ isOk: true, value: undefined });

    const lookedUp = await lookupShip(fleet, { crewToken: caller, target: { name: 'crm' } });
    expect(lookedUp?.statement).toEqual({ by: 'crew', version: 1, ...statement });
  });

  it("answers the fleet's refusal", async () => {
    const stated = await createRestFleetDoor(fleet.url).setStatement('aeolus_ct_v1_not-a-crew-token', statementOf({ partyName: 'crm', tools: [], repeatable: new Set(), timing: { waitMs: 10_000, deadlineMs: 300_000 }, requirements: NO_SCOPE_REQUIREMENTS }));

    expect(stated.isOk).toBe(false);
  });
});

describe("argo's repeatable marks in Postgres", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = createPrismaClient(await migratedDatabase(inject('postgresUrl')));
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('keeps the marked tools of each party, and takes a mark off', async () => {
    const marks = createPrismaToolMarks(prisma);
    await marks.mark(FLEET, { party: 'crm', tool: 'create_deal', isRepeatable: true });
    await marks.mark(FLEET, { party: 'crm', tool: 'list_deals', isRepeatable: true });
    await marks.mark(FLEET, { party: 'crm', tool: 'create_deal', isRepeatable: true });
    await marks.mark(FLEET, { party: 'erp', tool: 'post_invoice', isRepeatable: true });
    await marks.mark(FLEET, { party: 'crm', tool: 'list_deals', isRepeatable: false });
    await marks.mark(FLEET, { party: 'crm', tool: 'never_marked', isRepeatable: false });

    await expect(marks.repeatable(FLEET, 'crm')).resolves.toEqual(new Set(['create_deal']));
  });

  it('forgets a fleet with its marks (decision 0021)', async () => {
    const marks = createPrismaToolMarks(prisma);
    await marks.mark(OTHER_FLEET, { party: 'crm', tool: 'create_deal', isRepeatable: true });

    await createPrismaFleetForgetter(prisma).forget(OTHER_FLEET);

    await expect(marks.repeatable(OTHER_FLEET, 'crm')).resolves.toEqual(new Set());
  });
});

describe("the gateway's calls in Postgres", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = createPrismaClient(await migratedDatabase(inject('postgresUrl')));
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const REPLY = { to: 'shp_01m3tbfspe96yf1rnr4ank9agt', inReplyTo: 'msg_01m3tbfspe96yf1rnr4ank9m01', contentType: 'application/vnd.aeolus.mcp-result+json; name=list_deals', payload: '{}', idempotencyKey: 'mcp-result:msg_01m3tbfspe96yf1rnr4ank9m01' } as const;

  it('keeps each call by delivery, with its reply until it is sent', async () => {
    const calls = createPrismaCalls(prisma);
    await calls.save({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d01', fleetId: FLEET, party: 'crm', state: 'calling', reply: null });
    await calls.save({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d01', fleetId: FLEET, party: 'crm', state: 'answered', reply: REPLY });

    await expect(calls.find('dlv_01m3tbfspe96yf1rnr4ank9d01')).resolves.toEqual({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d01', fleetId: FLEET, party: 'crm', state: 'answered', reply: REPLY });
    await expect(calls.find('dlv_01m3tbfspe96yf1rnr4ank9d09')).resolves.toBeUndefined();
  });

  it('recovers a partial media upload plan and replaces it with the final reply', async () => {
    const calls = createPrismaCalls(prisma);
    const call = { deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d03', fleetId: FLEET, party: 'crm', state: 'answered' } as const;
    const first = 'med_01m3tbfspe96yf1rnr4ank9m01';
    const second = 'med_01m3tbfspe96yf1rnr4ank9m02';
    const pending = { ...REPLY, payload: '', uploadPlan: {
      result: { content: [null, null], isError: false },
      attachments: [
        { index: 0, name: 'first.png', contentType: 'image/png', data: '', encoding: 'base64', mediaId: first },
        { index: 1, name: 'second.png', contentType: 'image/png', data: 'YQ==', encoding: 'base64' },
      ],
    } } as const;
    await calls.save({ ...call, reply: pending });
    await expect(createPrismaCalls(prisma).find(call.deliveryId)).resolves.toEqual({ ...call, reply: pending });

    const final = { ...REPLY, media: [first, second] } as const;
    await calls.save({ ...call, reply: final });
    await expect(createPrismaCalls(prisma).find(call.deliveryId)).resolves.toEqual({ ...call, reply: final });
  });

  it('recovers ten files of 25 MB each without calling the tool again', async () => {
    const delivery = aPushedDelivery({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d07' });
    const party = anAttioParty({ fleetId: FLEET, name: 'crm', credential: { kind: 'none' } });
    const data = `${'YWFh'.repeat(8_738_133)}YQ==`;
    const content = Array.from({ length: 10 }, () => ({ type: 'image', data, mimeType: 'image/png' }));
    const servers = fakeMcpServers();
    servers.state.outcome = { kind: 'answered', result: { content, isError: false } };
    const crew = fakeProxyShipCrew();
    const marks = memoryToolMarks();
    await marks.mark(FLEET, { party: party.name, tool: 'list_deals', isRepeatable: true });
    const hand = () => createHandCall({
      calls: createPrismaCalls(prisma),
      crew,
      servers,
      marks,
      parties: memoryPartyStore(),
      requirements: memoryScopeRequirements(),
      checkScopes: () => Promise.resolve({ kind: 'holds' }),
      grantCalls: {
        grantOf: () => Promise.resolve({ kind: 'unread' }),
        callUnder: () => Promise.resolve({ kind: 'unanswered', reason: 'No grant' }),
      },
      timeoutMs: 1_000,
    });
    crew.state.putRefusal = () => ({ code: 'UNAVAILABLE', message: 'No put response' });

    await expect(hand()({ party, delivery })).resolves.toEqual({ kind: 'again' });
    crew.state.putRefusal = undefined;
    await expect(hand()({ party, delivery: { ...delivery, state: 'handed', handOverNumber: 1 } })).resolves.toEqual({ kind: 'handled' });

    expect(servers.called).toHaveLength(1);
    expect(crew.sent()[0]?.media).toHaveLength(10);
    expect([...crew.media.values()].every((file) => file.data === data)).toBe(true);
    expect(await prisma.callMedia.count({ where: { fleetId: FLEET, deliveryId: delivery.deliveryId } })).toBe(0);
  }, 120_000);

  it('finds pending handled reports only for the current fleet and party', async () => {
    const calls = createPrismaCalls(prisma);
    const call = { deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d04', fleetId: FLEET, party: 'crm', state: 'sent', reply: REPLY } as const;
    await calls.save(call);
    await calls.save({ ...call, deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d05', fleetId: OTHER_FLEET });
    await calls.save({ ...call, deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d06', party: 'erp' });

    const scope = { fleetId: FLEET, party: 'crm', limit: 1, excluding: [] };
    await expect(createPrismaCalls(prisma).sent(scope)).resolves.toEqual([call]);
    await expect(createPrismaCalls(prisma).sent({ ...scope, excluding: [call.deliveryId] })).resolves.toEqual([]);
  });

  it('forgets a fleet with its calls (decision 0021)', async () => {
    const calls = createPrismaCalls(prisma);
    await calls.save({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9d02', fleetId: OTHER_FLEET, party: 'crm', state: 'mayHaveRun', reply: null });

    await createPrismaFleetForgetter(prisma).forget(OTHER_FLEET);

    await expect(calls.find('dlv_01m3tbfspe96yf1rnr4ank9d02')).resolves.toBeUndefined();
  });
});
