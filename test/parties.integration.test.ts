import type { FleetId, ShipId } from '@aeolus-fleet/common';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { migrateDatabase } from '../src/adapters/prisma/migrate.js';
import { createPrismaClient, type PrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaFleetForgetter } from '../src/adapters/prisma/fleet-forgetter.js';
import { createPrismaPartyStore } from '../src/adapters/prisma/party-store.js';
import { createPrismaScopeRequirements } from '../src/adapters/prisma/scope-requirements.js';
import type { McpServerParty } from '../src/core/parties/party.js';
import type { SignInClient } from '../src/core/vault/credential.js';
import { createPrismaSignInNotices } from '../src/adapters/prisma/sign-in-notices.js';
import { migratedDatabase } from './support/database.js';
import { ATTIO_CLIENT, MATHILDE_SHIP_ID } from './support/party-grant-fakes.js';

const FLEET: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const OTHER_FLEET: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8zz';
/** The fleet of the tool switch tests, so the list of FLEET's parties stays its own. */
const SWITCHED_FLEET: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sw';
/** The fleet of the scope requirement tests. */
const REQUIRING_FLEET: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8rq';
const PROXY: ShipId = 'shp_01m3tbfspe96yf1rnr4ank9crm';
const AT = new Date('2026-10-18T13:00:00.000Z');

let prisma: PrismaClient;
let databaseUrl: string;

beforeAll(async () => {
  databaseUrl = await migratedDatabase(inject('postgresUrl'));
  prisma = createPrismaClient(databaseUrl);
});

afterAll(async () => {
  await prisma.$disconnect();
});

function aParty(overrides: Partial<McpServerParty> = {}): McpServerParty {
  return {
    fleetId: FLEET,
    name: 'crm',
    kind: 'mcpServer', displayName: null,
    url: 'https://crm.example.com/mcp',
    credential: { kind: 'clientCredentials', clientId: 'gw', clientSecret: 's', issuer: 'https://auth.example.com', scope: 'crm.read' },
    concurrencyLimit: 4,
    state: 'commissioning',
    proxyShipId: null,
    secret: null,
    crewToken: null,
    requestId: 'a-1',
    requestHash: 'h',
    approvedAt: AT,
    toolSwitches: null,
    ...overrides,
  };
}

describe("the gateway's parties and their vault in Postgres", () => {
  it.each(['automatic', 'fixed', 'url'] as const)('keeps the issuer-bound %s identity and authentication method in its own fleet', async (source) => {
    const store = createPrismaPartyStore(prisma);
    const client: SignInClient = { ...ATTIO_CLIENT, source, urlMode: source === 'url' ? 'plain' : null, isGatewayOwned: source === 'automatic', tokenEndpointAuthMethod: source === 'url' ? 'none' : 'client_secret_basic', clientSecret: source === 'url' ? null : ATTIO_CLIENT.clientSecret, revocationEndpointAuthMethods: ['none', 'client_secret_basic'] };
    const party = aParty({ fleetId: SWITCHED_FLEET, name: `identity-${source}`, credential: { kind: 'personSignIn', client } });
    await store.save(party);
    await expect(createPrismaPartyStore(prisma).find(SWITCHED_FLEET, party.name)).resolves.toEqual(party);
    await expect(store.find(OTHER_FLEET, party.name)).resolves.toBeUndefined();
  });

  it('keeps a party with its credential, and each step after it', async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty());
    await store.save(aParty({ state: 'awaitingCrew', proxyShipId: PROXY, secret: 'aeolus_sk_v1_proxy' }));
    await store.save(aParty({ state: 'crewed', proxyShipId: PROXY, crewToken: 'aeolus_ct_v1_proxy' }));

    await expect(store.find(FLEET, 'crm')).resolves.toEqual(aParty({ state: 'crewed', proxyShipId: PROXY, crewToken: 'aeolus_ct_v1_proxy' }));
  });

  it('keeps a server that asks for no credential (aeolus-fleet#1153)', async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'vault', credential: { kind: 'none' } }));

    await expect(store.find(SWITCHED_FLEET, 'vault')).resolves.toEqual(aParty({ fleetId: SWITCHED_FLEET, name: 'vault', credential: { kind: 'none' } }));
  });

  it('keeps the tool switches a server was added with, and a save after leaves them as they are (aeolus-fleet#1151)', async () => {
    const store = createPrismaPartyStore(prisma);
    const switches = new Map([['list_contacts', true], ['create_deal', false]]);
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'sales', toolSwitches: switches }));
    await store.switchTools({ fleetId: SWITCHED_FLEET, name: 'sales' }, { listed: ['list_contacts', 'create_deal'], switched: new Map([['create_deal', true]]) });

    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'sales', state: 'crewed', proxyShipId: PROXY, crewToken: 'aeolus_ct_v1_proxy', toolSwitches: switches }));

    await expect(store.find(SWITCHED_FLEET, 'sales')).resolves.toMatchObject({ state: 'crewed', toolSwitches: new Map([['list_contacts', true], ['create_deal', true]]) });
  });

  it("keeps a server's own title as its display name, refreshed on each connect, and a save after leaves it as it is", async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'linear' }));
    const first = await store.find(SWITCHED_FLEET, 'linear');

    await store.keepDisplayName({ fleetId: SWITCHED_FLEET, name: 'linear' }, 'Linear');
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'linear', state: 'crewed', proxyShipId: PROXY, crewToken: 'aeolus_ct_v1_proxy' }));
    const kept = await store.find(SWITCHED_FLEET, 'linear');
    await store.keepDisplayName({ fleetId: SWITCHED_FLEET, name: 'linear' }, null);

    expect([first, kept, await store.find(SWITCHED_FLEET, 'linear')].map((party) => party?.kind === 'mcpServer' && party.displayName)).toEqual([null, 'Linear', null]);
  });

  it("changes only the scope a sign-in server's client asks for, in its fleet, keeping its list and secret (oauth-fixed-clients Q3)", async () => {
    const store = createPrismaPartyStore(prisma);
    const client: SignInClient = { ...ATTIO_CLIENT, offeredScopes: ['mcp', 'records', 'offline_access'], scope: 'mcp records offline_access' };
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'scoped', credential: { kind: 'personSignIn', client } }));
    await store.save(aParty({ fleetId: OTHER_FLEET, name: 'scoped', credential: { kind: 'personSignIn', client } }));

    const isKept = await store.keepSignInScope({ fleetId: SWITCHED_FLEET, name: 'scoped' }, { requestId: 'a-1', clientId: client.clientId, scope: 'mcp offline_access' });

    expect(isKept).toBe(true);
    await expect(store.find(SWITCHED_FLEET, 'scoped')).resolves.toMatchObject({ credential: { kind: 'personSignIn', client: { ...client, scope: 'mcp offline_access' } } });
    await expect(store.find(OTHER_FLEET, 'scoped')).resolves.toMatchObject({ credential: { client: { scope: 'mcp records offline_access' } } });
  });

  it("keeps no scope on a party replaced under the same name, by another request or client than the one read", async () => {
    const store = createPrismaPartyStore(prisma);
    const client: SignInClient = { ...ATTIO_CLIENT, offeredScopes: ['mcp', 'records'], scope: 'mcp records' };
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'replaced', requestId: 'second', credential: { kind: 'personSignIn', client } }));

    const kept = [
      await store.keepSignInScope({ fleetId: SWITCHED_FLEET, name: 'replaced' }, { requestId: 'first', clientId: client.clientId, scope: 'mcp' }),
      await store.keepSignInScope({ fleetId: SWITCHED_FLEET, name: 'replaced' }, { requestId: 'second', clientId: 'another-client', scope: 'mcp' }),
    ];

    expect(kept).toEqual([false, false]);
    await expect(store.find(SWITCHED_FLEET, 'replaced')).resolves.toMatchObject({ credential: { client: { scope: 'mcp records' } } });
  });

  it('switches one tool of a server with no switches kept, keeping every other tool listed on', async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'old' }));

    await store.switchTools({ fleetId: SWITCHED_FLEET, name: 'old' }, { listed: ['list_contacts', 'create_deal'], switched: new Map([['create_deal', false]]) });

    await expect(store.find(SWITCHED_FLEET, 'old')).resolves.toMatchObject({ toolSwitches: new Map([['list_contacts', true], ['create_deal', false]]) });
  });

  it('keeps both of two switches made at once', async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'busy', toolSwitches: new Map([['list_contacts', true], ['create_deal', true]]) }));

    await Promise.all([
      store.switchTools({ fleetId: SWITCHED_FLEET, name: 'busy' }, { listed: ['list_contacts', 'create_deal'], switched: new Map([['list_contacts', false]]) }),
      store.switchTools({ fleetId: SWITCHED_FLEET, name: 'busy' }, { listed: ['list_contacts', 'create_deal'], switched: new Map([['create_deal', false]]) }),
    ]);

    await expect(store.find(SWITCHED_FLEET, 'busy')).resolves.toMatchObject({ toolSwitches: new Map([['list_contacts', false], ['create_deal', false]]) });
  });

  it("switches the tools of the party in its own fleet only", async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'shared', toolSwitches: new Map([['list_contacts', true]]) }));
    await store.save(aParty({ name: 'shared', fleetId: OTHER_FLEET, toolSwitches: new Map([['list_contacts', true]]) }));

    await store.switchTools({ fleetId: OTHER_FLEET, name: 'shared' }, { listed: ['list_contacts'], switched: new Map([['list_contacts', false]]) });

    await expect(store.find(SWITCHED_FLEET, 'shared')).resolves.toMatchObject({ toolSwitches: new Map([['list_contacts', true]]) });
  });

  it("lists one fleet's parties, and removes one", async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty({ name: 'erp', credential: { kind: 'bearer', token: 't' } }));
    await store.save(aParty({ name: 'crm', fleetId: OTHER_FLEET }));
    await store.remove(FLEET, 'crm');

    await expect(store.list(FLEET).then((parties) => parties.map((party) => party.name))).resolves.toEqual(['erp']);
  });

  it('keeps an MCP client party, found by its client id', async () => {
    const store = createPrismaPartyStore(prisma);
    const { fleetId, state, proxyShipId, secret, crewToken, requestId, requestHash, approvedAt } = aParty();
    const party = { fleetId, name: 'claude', kind: 'mcpClient' as const, clientId: 'https://claude.example.com/client.json', state, proxyShipId, secret, crewToken, requestId, requestHash, approvedAt };
    await store.save(party);

    await expect(Promise.all([store.findByClient(FLEET, 'https://claude.example.com/client.json'), store.findByClient(OTHER_FLEET, 'https://claude.example.com/client.json')])).resolves.toEqual([party, undefined]);
  });

  it('finds a server from any fleet by its gateway URL client id alone, and no longer once it is removed (decision 0074)', async () => {
    const store = createPrismaPartyStore(prisma);
    const urlClientId = 'https://gateway.example.com/outside-oauth/clients/2b8f0c4e-1d2a-4e5f-9a7b-3c6d8e0f1a2b';
    const client: SignInClient = { ...ATTIO_CLIENT, source: 'url', urlMode: 'document', clientId: urlClientId, clientSecret: null, tokenEndpointAuthMethod: 'none' };
    const party = aParty({ fleetId: OTHER_FLEET, name: 'documented', credential: { kind: 'personSignIn', client } });
    await store.save(party);
    await store.save(aParty({ fleetId: OTHER_FLEET, name: 'registered', credential: { kind: 'personSignIn', client: { ...ATTIO_CLIENT, clientId: 'registered-client' } } }));

    await expect(store.findByUrlClient(urlClientId)).resolves.toEqual(party);
    await expect(store.findByUrlClient('registered-client')).resolves.toBeUndefined();
    await store.remove(OTHER_FLEET, 'documented');
    await expect(store.findByUrlClient(urlClientId)).resolves.toBeUndefined();
  });

  it("keeps an A2A client party, found from any fleet by its bearer's hash alone (decision 0060)", async () => {
    const store = createPrismaPartyStore(prisma);
    const { fleetId, state, proxyShipId, secret, crewToken, requestId, requestHash, approvedAt } = aParty();
    const party = { fleetId, name: 'supplier', kind: 'a2aClient' as const, bearerHash: 'hash-of-bearer', state, proxyShipId, secret, crewToken, requestId, requestHash, approvedAt };
    await store.save(party);

    await expect(Promise.all([store.findByBearer('hash-of-bearer'), store.findByBearer('hash-of-another')])).resolves.toEqual([party, undefined]);
  });

  it('keeps an A2A agent party with its card address, credential, calls at once and repeatable mark (slice 5)', async () => {
    const store = createPrismaPartyStore(prisma);
    const { state, proxyShipId, secret, crewToken, requestId, requestHash, approvedAt } = aParty();
    const agent = { fleetId: SWITCHED_FLEET, name: 'quotes', kind: 'a2aAgent' as const, cardUrl: 'https://agent.supplier.example/.well-known/agent-card.json', credential: { kind: 'bearer' as const, token: 'tok-1' }, concurrencyLimit: 3, isRepeatable: true, state, proxyShipId, secret, crewToken, requestId, requestHash, approvedAt };
    await store.save(agent);
    await store.save({ ...agent, isRepeatable: false });

    await expect(store.find(SWITCHED_FLEET, 'quotes')).resolves.toEqual({ ...agent, isRepeatable: false });
  });

  it('forgets a fleet with its parties and their credentials (decision 0021)', async () => {
    const store = createPrismaPartyStore(prisma);
    await store.save(aParty({ fleetId: OTHER_FLEET, name: 'ledger' }));

    await createPrismaFleetForgetter(prisma).forget(OTHER_FLEET);

    await expect(store.list(OTHER_FLEET)).resolves.toEqual([]);
  });
});

describe("each party's required scopes in Postgres (design gateway-scopes, 4.2)", () => {
  it('needs nothing of a party none were set for', async () => {
    await createPrismaPartyStore(prisma).save(aParty({ fleetId: REQUIRING_FLEET, name: 'fresh' }));

    await expect(createPrismaScopeRequirements(prisma).find(REQUIRING_FLEET, 'fresh')).resolves.toEqual({ version: 0, party: [], tools: new Map() });
  });

  it("keeps the party's set and each tool's, at the next version", async () => {
    await createPrismaPartyStore(prisma).save(aParty({ fleetId: REQUIRING_FLEET, name: 'crm' }));
    const store = createPrismaScopeRequirements(prisma);

    await store.change({ fleetId: REQUIRING_FLEET, name: 'crm' }, { version: 0, party: ['crm:use'], tools: new Map([['update_lead', ['crm:write-leads']], ['read_lead', ['crm:read-leads']]]) });
    const changed = await store.change({ fleetId: REQUIRING_FLEET, name: 'crm' }, { version: 1, tools: new Map([['read_lead', []], ['delete_lead', ['crm:write-leads', 'crm:admin']]]) });

    const expected = { version: 2, party: ['crm:use'], tools: new Map([['update_lead', ['crm:write-leads']], ['delete_lead', ['crm:write-leads', 'crm:admin']]]) };
    expect(changed).toEqual(expected);
    await expect(store.find(REQUIRING_FLEET, 'crm')).resolves.toEqual(expected);
  });

  it('refuses a change made on requirements another change moved on, keeping the other', async () => {
    await createPrismaPartyStore(prisma).save(aParty({ fleetId: REQUIRING_FLEET, name: 'raced' }));
    const store = createPrismaScopeRequirements(prisma);

    const both = await Promise.all([
      store.change({ fleetId: REQUIRING_FLEET, name: 'raced' }, { version: 0, party: ['crm:read-leads'], tools: new Map() }),
      store.change({ fleetId: REQUIRING_FLEET, name: 'raced' }, { version: 0, party: ['crm:write-leads'], tools: new Map() }),
    ]);

    const kept = await store.find(REQUIRING_FLEET, 'raced');
    expect({ refused: both.filter((change) => change === undefined).length, version: kept.version, party: both.find((change) => change !== undefined)?.party }).toEqual({ refused: 1, version: 1, party: kept.party });
  });

  it('changes the party in its own fleet only', async () => {
    await createPrismaPartyStore(prisma).save(aParty({ fleetId: REQUIRING_FLEET, name: 'shared-req' }));
    await createPrismaPartyStore(prisma).save(aParty({ fleetId: OTHER_FLEET, name: 'shared-req' }));
    const store = createPrismaScopeRequirements(prisma);

    await store.change({ fleetId: OTHER_FLEET, name: 'shared-req' }, { version: 0, party: ['crm:use'], tools: new Map() });

    await expect(store.find(REQUIRING_FLEET, 'shared-req')).resolves.toEqual({ version: 0, party: [], tools: new Map() });
  });

  it('removes the open sign-in notices of a retired party, so the same name added again opens its notice afresh', async () => {
    const fleetId: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sx';
    const parties = createPrismaPartyStore(prisma);
    const notices = createPrismaSignInNotices(prisma);
    await parties.save(aParty({ fleetId, name: 'attio' }));
    await notices.open(fleetId, { party: 'attio', personShipId: MATHILDE_SHIP_ID, noticeId: 'ntc-1' });
    await notices.markTold(fleetId, { party: 'attio', personShipId: MATHILDE_SHIP_ID, stepMessageId: null });
    await notices.open(fleetId, { party: 'crm', personShipId: MATHILDE_SHIP_ID, noticeId: 'ntc-other' });

    await parties.remove(fleetId, 'attio');
    await parties.save(aParty({ fleetId, name: 'attio' }));

    await expect(notices.open(fleetId, { party: 'attio', personShipId: MATHILDE_SHIP_ID, noticeId: 'ntc-2' })).resolves.toEqual({ noticeId: 'ntc-2', isTold: false, stepMessageId: null });
    await expect(notices.open(fleetId, { party: 'crm', personShipId: MATHILDE_SHIP_ID, noticeId: 'ntc-x' })).resolves.toEqual({ noticeId: 'ntc-other', isTold: false, stepMessageId: null });
  });

  it('keeps the requirements when the party is saved again, and removes them with the party', async () => {
    const parties = createPrismaPartyStore(prisma);
    await parties.save(aParty({ fleetId: REQUIRING_FLEET, name: 'retired' }));
    const store = createPrismaScopeRequirements(prisma);
    await store.change({ fleetId: REQUIRING_FLEET, name: 'retired' }, { version: 0, party: ['crm:use'], tools: new Map() });
    await parties.save(aParty({ fleetId: REQUIRING_FLEET, name: 'retired', state: 'crewed', proxyShipId: PROXY, crewToken: 'aeolus_ct_v1_proxy' }));
    await expect(store.find(REQUIRING_FLEET, 'retired')).resolves.toMatchObject({ version: 1, party: ['crm:use'] });

    await parties.remove(REQUIRING_FLEET, 'retired');
    await parties.save(aParty({ fleetId: REQUIRING_FLEET, name: 'retired' }));

    await expect(store.find(REQUIRING_FLEET, 'retired')).resolves.toEqual({ version: 0, party: [], tools: new Map() });
  });
});


describe('the client identity data migration', () => {
  it('records automatic ownership and the authentication used by pre-migration public and secret clients', async () => {
    const store = createPrismaPartyStore(prisma);
    for (const clientSecret of [null, 'existing-secret']) {
      const name = clientSecret === null ? 'legacy-public' : 'legacy-secret';
      await store.save(aParty({ fleetId: SWITCHED_FLEET, name }));
      await prisma.party.update({ where: { fleetId_name: { fleetId: SWITCHED_FLEET, name } }, data: { credential: {
        kind: 'personSignIn', client: {
          issuer: ATTIO_CLIENT.issuer, authorizationEndpoint: ATTIO_CLIENT.authorizationEndpoint,
          tokenEndpoint: ATTIO_CLIENT.tokenEndpoint, revocationEndpoint: ATTIO_CLIENT.revocationEndpoint,
          isIssuerInResponse: false, clientId: 'existing-client', clientSecret,
          registrationClientUri: null, registrationAccessToken: null,
          resource: ATTIO_CLIENT.resource, scope: ATTIO_CLIENT.scope,
        },
      } } });
    }
    await prisma.$executeRaw`DELETE FROM "_prisma_migrations" WHERE migration_name IN ('20261114170000_outside_client_identities', '20261114200000_client_metadata_documents', '20261214090000_sign_in_offered_scopes')`;
    await migrateDatabase(databaseUrl);

    for (const [name, method] of [['legacy-public', 'none'], ['legacy-secret', 'client_secret_post']]) {
      await expect(store.find(SWITCHED_FLEET, name ?? '')).resolves.toMatchObject({ credential: { client: {
        source: 'automatic', urlMode: null, isGatewayOwned: true, tokenEndpointAuthMethod: method,
        revocationEndpointAuthMethods: [method], issuer: ATTIO_CLIENT.issuer, clientId: 'existing-client',
        // Every scope it asked for is read as its list, kept whole (oauth-fixed-clients Q3).
        offeredScopes: ['mcp', 'offline_access', 'openid'],
      } } });
    }
  });
});

describe('the client metadata document data migration', () => {
  it('marks a pre-migration gateway URL client plain and finds it by its URL client id', async () => {
    const store = createPrismaPartyStore(prisma);
    const urlClientId = 'https://gateway.example.com/outside-oauth/clients/7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
    // As the gateway kept a URL client before it had a mode.
    const preMigration = Object.fromEntries(Object.entries({ ...ATTIO_CLIENT, source: 'url', clientId: urlClientId, clientSecret: null, tokenEndpointAuthMethod: 'none' }).filter(([field]) => field !== 'urlMode'));
    await store.save(aParty({ fleetId: SWITCHED_FLEET, name: 'legacy-url' }));
    await prisma.party.update({ where: { fleetId_name: { fleetId: SWITCHED_FLEET, name: 'legacy-url' } }, data: { credential: { kind: 'personSignIn', client: preMigration } } });
    await prisma.$executeRaw`DELETE FROM "_prisma_migrations" WHERE migration_name = '20261114200000_client_metadata_documents'`;
    await migrateDatabase(databaseUrl);

    await expect(store.findByUrlClient(urlClientId)).resolves.toMatchObject({ name: 'legacy-url', credential: { client: { source: 'url', urlMode: 'plain', clientId: urlClientId } } });
  });
});
