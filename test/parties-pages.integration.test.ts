import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';

import { createPrismaClient } from '../src/adapters/prisma/client.js';
import { createPrismaPartyStore } from '../src/adapters/prisma/party-store.js';
import { createPrismaScopeRequirements } from '../src/adapters/prisma/scope-requirements.js';
import { EVERY_FIFTY_TOOL, startFiftyTools, type FiftyTools } from './fixtures/fifty-tools/fifty-tools.js';
import { charlotteIn, PAGASAE_APP_CLIENT, PAGASAE_CLIENT, startFakePagasae, type FakePagasae } from './support/fake-pagasae.js';
import { aFreePort, aNewDatabaseUrl, startFleetServer, type FleetServer } from './support/fleet-server.js';
import { startGateway, type RunningGateway } from './support/gateway-bin.js';
import { ATTIO_CLIENT, anAttioParty } from './support/party-grant-fakes.js';
import { TEST_GATEWAY_SECRET } from './support/mcp-client.js';

// The parties pages are the web app's (header design part 5): its server
// calls the gateway's API as the account the shared sign-in names, in the
// fleet the page's address names. Here pagasae is a fake; the gateway, its
// web app and the fleet are real.

const FLEET = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const SIGN_IN = 'charlotte-shared-sign-in';
const READER_SIGN_IN = 'charlotte-reads-shared-sign-in';
const APPROVER_SIGN_IN = 'charlotte-approves-shared-sign-in';
const LABS = 'flt_01m4ajt7abh4rypkmdnjene67g';
const SECOND_FLEET_SIGN_IN = 'charlotte-in-labs-first-shared-sign-in';
const UNLISTED_SIGN_IN = 'charlotte-pagasae-lists-nothing-shared-sign-in';
const PERSON_SIGN_IN = 'charlotte-with-her-person-ship-shared-sign-in';
const APPROVING_PERSON_SIGN_IN = 'charlotte-approves-with-her-person-ship-shared-sign-in';
const STARTUP_MS = 60_000;
const POLL_MS = 250;
const PAGE = { accept: 'text/html', cookie: `aeolus_account_session=${SIGN_IN}` };

/** A page's text as a person reads it: its tags and React's text markers gone, its spaces as one. */
function textOf(html: string): string {
  return html.replaceAll(/<[^>]*>/g, '').replaceAll(/\s+/g, ' ');
}

/** The hidden fields of the form with this test id, as the page rendered them before its script took over. */
function hiddenFieldsOf(html: string, testId: string): FormData {
  const form = new FormData();
  const start = html.indexOf(`data-testid="${testId}"`);
  const section = html.slice(start, html.indexOf('</form>', start));
  for (const [, name = '', value = ''] of section.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)) {
    form.append(name.replaceAll('&quot;', '"').replaceAll('&amp;', '&'), value.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
  }
  return form;
}

let fleet: FleetServer;
let fiftyTools: FiftyTools;
let pagasae: FakePagasae;
let gateway: RunningGateway | undefined;
let address: string;
/** The gateway's own database, where a party is put as the gateway keeps it. */
let gatewayDatabaseUrl: string;

beforeAll(async () => {
  fleet = await startFleetServer(inject('postgresUrl'));
  pagasae = await startFakePagasae();
  fiftyTools = await startFiftyTools();
  pagasae.sharedSignIn(SIGN_IN, { ...charlotteIn(pagasae, FLEET), scope: 'fleet:read fleet:network fleet:manage' });
  pagasae.sharedSignIn(READER_SIGN_IN, { ...charlotteIn(pagasae, FLEET), scope: 'fleet:read' });
  pagasae.sharedSignIn(APPROVER_SIGN_IN, { ...charlotteIn(pagasae, FLEET), scope: 'fleet:read gateway:approve' });
  pagasae.sharedSignIn(SECOND_FLEET_SIGN_IN, charlotteIn(pagasae, FLEET));
  pagasae.listFor(SECOND_FLEET_SIGN_IN, [
    { id: LABS, name: 'Labs' },
    { id: FLEET, name: 'Acme' },
  ]);
  pagasae.sharedSignIn(UNLISTED_SIGN_IN, charlotteIn(pagasae, FLEET));
  pagasae.sharedSignIn(PERSON_SIGN_IN, { ...charlotteIn(pagasae, FLEET), person_ship: 'shp_01m3tb1zgr5h2ffee12xnch8sw' });
  pagasae.sharedSignIn(APPROVING_PERSON_SIGN_IN, { ...charlotteIn(pagasae, FLEET), scope: 'fleet:read gateway:approve', person_ship: 'shp_01m3tb1zgr5h2ffee12xnch8sw' });
  pagasae.listFor(UNLISTED_SIGN_IN, 'unavailable');
  const port = await aFreePort();
  address = `http://127.0.0.1:${String(port)}`;
  gatewayDatabaseUrl = aNewDatabaseUrl(inject('postgresUrl'), 'gateway');
  gateway = startGateway({
    DATABASE_URL: gatewayDatabaseUrl,
    FLEET_URL: fleet.url,
    PORT: String(port),
    LOG_LEVEL: 'silent',
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    PAGASAE_URL: pagasae.url,
    PAGASAE_CLIENT_ID: PAGASAE_CLIENT.clientId,
    PAGASAE_CLIENT_SECRET: PAGASAE_CLIENT.clientSecret,
    PAGASAE_APP_CLIENT_ID: PAGASAE_APP_CLIENT.clientId,
    PAGASAE_APP_CLIENT_SECRET: PAGASAE_APP_CLIENT.clientSecret,
  });
  // The gateway takes a moment to start, and its web app compiles as it is first asked.
  // expect.poll runs only inside a test, so a hook retries with vi.waitFor.
  await vi.waitFor(async () => {
    expect(await fetch(`${address}/api/health`).then((response) => response.status, () => undefined)).toBe(200);
  }, { timeout: STARTUP_MS, interval: POLL_MS });
}, 120_000);

afterAll(async () => {
  await gateway?.stop();
  await pagasae.stop();
  await fiftyTools.close();
  await fleet.stop();
});

describe('the parties pages, as the account signed in', () => {
  it('shows the outside parties of the fleet the address names, with the switch for an account holding fleet:network', async () => {
    const page = await fetch(`${address}/outside-parties?fleet=${FLEET}`, { headers: PAGE });
    const body = await page.text();

    expect(page.status).toBe(200);
    expect(body).toContain('data-testid="outside-parties-turn"');
    expect(textOf(body)).toContain('Outside parties are off');
    expect(textOf(body)).toContain('No outside party yet.');
  }, 60_000);

  it('shows an account that only reads the fleet neither the switch nor Add server, and says what the switch needs', async () => {
    const page = await fetch(`${address}/outside-parties?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${READER_SIGN_IN}` } });
    const body = await page.text();

    expect({ hasSwitch: body.includes('data-testid="outside-parties-turn"'), hasAdd: body.includes('data-testid="outside-parties-add"') }).toEqual({ hasSwitch: false, hasAdd: false });
    expect(textOf(body)).toContain('Turning them on or off needs fleet:network.');
  }, 60_000);

  it("sends the switch's form, before the page's script took over, to the API and says why the API refused it", async () => {
    const page = await (await fetch(`${address}/outside-parties?fleet=${FLEET}`, { headers: PAGE })).text();

    const answer = await fetch(`${address}/outside-parties?fleet=${FLEET}`, { method: 'POST', headers: { ...PAGE, origin: address }, body: hiddenFieldsOf(page, 'outside-parties-switch') });

    // The gateway connected to no fleet here, so the API refuses; the page says so beside the switch.
    expect(answer.status).toBe(200);
    expect(textOf(await answer.text())).toContain('Turn onThe gateway is not connected to your fleet');
  }, 60_000);

  it("says why the API refused a party's page, its change and its retire, with the way back to the list in the crumbs (#191)", async () => {
    const pages = ['/outside-parties/linear', '/outside-parties/linear/change', '/outside-parties/linear/retire'];

    const bodies = await Promise.all(pages.map(async (page) => (await fetch(`${address}${page}?fleet=${FLEET}`, { headers: PAGE })).text()));

    expect(bodies.map((body) => body.includes('role="alert"') && /data-testid="bridge-crumb"[^>]*>.*?<a href="\/outside-parties\?fleet=[^"]*"/.test(body))).toEqual(pages.map(() => true));
  }, 60_000);

  it("checks a server from the address step, and shows the check's refusal on that step with the address kept", async () => {
    const page = await (await fetch(`${address}/outside-parties/add?fleet=${FLEET}`, { headers: PAGE })).text();
    const form = hiddenFieldsOf(page, 'add-server-address');
    form.append('url', 'http://127.0.0.1:9/mcp');
    form.append('credentialKind', 'bearer');
    form.append('token', 'a-token');

    const answer = await (await fetch(`${address}/outside-parties/add?fleet=${FLEET}`, { method: 'POST', headers: { ...PAGE, origin: address }, body: form })).text();

    expect({ isRefused: answer.includes('role="alert"'), isAddressKept: answer.includes('value="http://127.0.0.1:9/mcp"') }).toEqual({ isRefused: true, isAddressKept: true });
  }, 60_000);

  it("reads a sign-in server's sign-in from the address step with Next, and shows its refusal on that step with the address kept (oauth-fixed-clients Q7)", async () => {
    const page = await (await fetch(`${address}/outside-parties/add?fleet=${FLEET}`, { headers: PAGE })).text();
    const form = hiddenFieldsOf(page, 'add-server-address');
    form.append('url', 'http://127.0.0.1:9/mcp');
    form.append('credentialKind', 'personSignIn');

    const answer = await (await fetch(`${address}/outside-parties/add?fleet=${FLEET}`, { method: 'POST', headers: { ...PAGE, origin: address }, body: form })).text();

    expect({ isRefused: answer.includes('role="alert"'), isAddressKept: answer.includes('value="http://127.0.0.1:9/mcp"'), isAddressStep: answer.includes('data-testid="add-server-address"') }).toEqual({ isRefused: true, isAddressKept: true, isAddressStep: true });
  }, 60_000);

  it('offers No credential for a server on the add page and the Parties page (aeolus-fleet#1153)', async () => {
    const bodies = await Promise.all(['/outside-parties/add', '/parties'].map(async (path) => (await fetch(`${address}${path}?fleet=${FLEET}`, { headers: PAGE })).text()));

    expect(bodies.map((body) => /<option value="none"[^>]*>No credential<\/option>/.test(body))).toEqual([true, true]);
  }, 60_000);

  it('offers Each person signs in on the add page only, never on the Parties page, whose approval keeps a vault credential (decision 0067)', async () => {
    const bodies = await Promise.all(['/outside-parties/add', '/parties'].map(async (path) => (await fetch(`${address}${path}?fleet=${FLEET}`, { headers: PAGE })).text()));

    expect(bodies.map((body) => /<option value="personSignIn"[^>]*>Each person signs in<\/option>/.test(body))).toEqual([true, false]);
  }, 60_000);

  it('shows the Parties page with the form that approves a server to an account holding fleet:manage, and not to one that only reads', async () => {
    const bodies = await Promise.all(
      [SIGN_IN, READER_SIGN_IN].map(async (signIn) => (await fetch(`${address}/parties?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${signIn}` } })).text()),
    );

    expect(bodies.map((body) => ({ hasNoParty: textOf(body).includes('No party yet.'), hasApprove: body.includes('data-testid="parties-approve"') }))).toEqual([
      { hasNoParty: true, hasApprove: true },
      { hasNoParty: true, hasApprove: false },
    ]);
  }, 60_000);

  it("has the owner of a server it approves picked from the fleet's owner choices, never typed as an id (aeolus-fleet#1092)", async () => {
    const body = await (await fetch(`${address}/parties?fleet=${FLEET}`, { headers: PAGE })).text();

    const approve = body.slice(body.indexOf('data-testid="parties-approve"'));
    expect({ isPicked: approve.includes('data-testid="owner-field"'), isTyped: /<input[^>]*name="ownerShipId"/.test(approve) }).toEqual({ isPicked: true, isTyped: false });
  }, 60_000);

  it('shows Add A2A client to an account holding gateway:approve, and not to one that only reads (decision 0060)', async () => {
    const bodies = await Promise.all(
      [APPROVER_SIGN_IN, READER_SIGN_IN].map(async (signIn) => (await fetch(`${address}/outside-parties?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${signIn}` } })).text()),
    );

    expect(bodies.map((body) => body.includes('data-testid="outside-parties-add-a2a-client"'))).toEqual([true, false]);
  }, 60_000);

  it("adds an A2A client from its page: its name, its owner picked from the fleet's owner choices, and the approver's own scopes to tick", async () => {
    const body = await (await fetch(`${address}/outside-parties/add-a2a-client?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${APPROVER_SIGN_IN}` } })).text();

    const form = body.slice(body.indexOf('data-testid="add-a2a-client-form"'));
    expect({ hasForm: body.includes('data-testid="add-a2a-client-form"'), hasOwner: form.includes('data-testid="owner-field"'), hasScope: form.includes('name="scope:fleet:read"'), hasOwnScopeOnly: !form.includes('name="scope:fleet:manage"') }).toEqual({
      hasForm: true,
      hasOwner: true,
      hasScope: true,
      hasOwnScopeOnly: true,
    });
  }, 60_000);

  it('shows Add A2A agent to an account holding gateway:approve, and not to one that only reads (slice 5)', async () => {
    const bodies = await Promise.all(
      [APPROVER_SIGN_IN, READER_SIGN_IN].map(async (signIn) => (await fetch(`${address}/outside-parties?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${signIn}` } })).text()),
    );

    expect(bodies.map((body) => body.includes('data-testid="outside-parties-add-a2a-agent"'))).toEqual([true, false]);
  }, 60_000);

  it("adds an A2A agent from its page: its name, card address, credential, calls at once, its owner picked from the fleet's owner choices, and the approver's own scopes", async () => {
    const body = await (await fetch(`${address}/outside-parties/add-a2a-agent?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${APPROVER_SIGN_IN}` } })).text();

    const form = body.slice(body.indexOf('data-testid="add-a2a-agent-form"'));
    expect({
      hasForm: body.includes('data-testid="add-a2a-agent-form"'),
      hasCardUrl: form.includes('name="cardUrl"'),
      offersNoCredential: textOf(form).includes('No credential'),
      hasConcurrency: form.includes('name="concurrencyLimit"'),
      hasOwner: form.includes('data-testid="owner-field"'),
      hasOwnScopeOnly: form.includes('name="scope:fleet:read"') && !form.includes('name="scope:fleet:manage"'),
    }).toEqual({ hasForm: true, hasCardUrl: true, offersNoCredential: true, hasConcurrency: true, hasOwner: true, hasOwnScopeOnly: true });
  }, 60_000);

  it("shows an A2A agent's card address, credential and messages at once, and its repeatable mark: a switch to an approver, said to an account that only reads (A9)", async () => {
    const prisma = createPrismaClient(gatewayDatabaseUrl);
    await createPrismaPartyStore(prisma).save({
      fleetId: FLEET,
      name: 'quotes',
      kind: 'a2aAgent',
      cardUrl: 'https://agent.supplier.example/.well-known/agent-card.json',
      credential: { kind: 'bearer', token: 'tok-1' },
      concurrencyLimit: 3,
      isRepeatable: false,
      state: 'commissioning',
      proxyShipId: null,
      secret: null,
      crewToken: null,
      requestId: 'r-quotes',
      requestHash: 'h',
      approvedAt: new Date('2026-10-23T10:00:00.000Z'),
    });
    await prisma.$disconnect();

    const pageAs = async (signIn: string) => (await fetch(`${address}/outside-parties/quotes?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${signIn}` } })).text();
    const [approving, reading] = await Promise.all([pageAs(APPROVER_SIGN_IN), pageAs(READER_SIGN_IN)]);

    expect(textOf(approving)).toContain('Card addresshttps://agent.supplier.example/.well-known/agent-card.json');
    expect(textOf(approving)).toContain('CredentialBearer token');
    expect(textOf(approving)).toContain('Messages at once3');
    expect(approving).not.toContain('tok-1');
    expect(textOf(approving)).toContain('NeedsNothing');
    expect({ approver: approving.includes('data-testid="outside-party-repeatable-switch"'), reader: reading.includes('data-testid="outside-party-repeatable-switch"'), readerSees: textOf(reading).includes('Not repeatable') }).toEqual({ approver: true, reader: false, readerSees: true });
  }, 60_000);

  /** An outside MCP server kept as the gateway keeps it, with the scopes it needs. */
  async function serverSaved(party: { name: string; url: string; requirements: { party?: string[]; tools: Map<string, string[]> } }) {
    const prisma = createPrismaClient(gatewayDatabaseUrl);
    await createPrismaPartyStore(prisma).save({
      fleetId: FLEET,
      name: party.name,
      kind: 'mcpServer', displayName: null,
      url: party.url,
      credential: { kind: 'none' },
      concurrencyLimit: 4,
      toolSwitches: new Map(EVERY_FIFTY_TOOL.map((tool) => [tool, tool !== 'delete_lead'])),
      state: 'commissioning',
      proxyShipId: null,
      secret: null,
      crewToken: null,
      requestId: `r-${party.name}`,
      requestHash: 'h',
      approvedAt: new Date('2026-10-25T10:00:00.000Z'),
    });
    await createPrismaScopeRequirements(prisma).change({ fleetId: FLEET, name: party.name }, { version: 0, ...party.requirements });
    await prisma.$disconnect();
  }

  /** Attio added as a server where each person signs in, its proxy ship not commissioned yet; kept once for every test that opens its page. */
  async function attioSaved(): Promise<void> {
    const prisma = createPrismaClient(gatewayDatabaseUrl);
    const parties = createPrismaPartyStore(prisma);
    if ((await parties.find(FLEET, 'attio')) !== undefined) {
      await prisma.$disconnect();
      return;
    }
    await parties.save({
      fleetId: FLEET,
      name: 'attio',
      kind: 'mcpServer', displayName: null,
      url: 'https://mcp.attio.com/mcp',
      credential: {
        kind: 'personSignIn',
        client: {
          source: 'automatic',
          isGatewayOwned: true,
          tokenEndpointAuthMethod: 'none',
          revocationEndpointAuthMethods: ['client_secret_post'],
          issuer: 'https://app.attio.com',
          authorizationEndpoint: 'https://app.attio.com/oidc/authorize',
          tokenEndpoint: 'https://app.attio.com/oidc/token',
          revocationEndpoint: null,
          isIssuerInResponse: false,
          clientId: 'attio-client',
          clientSecret: null,
          registrationClientUri: null,
          registrationAccessToken: null,
          resource: 'https://mcp.attio.com/mcp',
          scope: 'openid offline_access',
          offeredScopes: ['openid', 'offline_access'],
        },
      },
      concurrencyLimit: 4,
      toolSwitches: new Map(),
      state: 'commissioning',
      proxyShipId: null,
      secret: null,
      crewToken: null,
      requestId: 'r-attio',
      requestHash: 'h',
      approvedAt: new Date('2026-10-29T10:00:00.000Z'),
    });
    await prisma.$disconnect();
  }

  it("shows your sign-in between a sign-in server's facts and its tools, and how a sign-in went; an account with no person ship is told it needs one (decision 0067, M2)", async () => {
    await attioSaved();
    const pageAs = async (signIn: string, said = '') => textOf(await (await fetch(`${address}/outside-parties/attio?fleet=${FLEET}${said}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${signIn}` } })).text());

    const [person, turnedAway, noPerson] = await Promise.all([pageAs(PERSON_SIGN_IN), pageAs(PERSON_SIGN_IN, '&sign-in=turned-away'), pageAs(SIGN_IN)]);

    expect(person).toContain('CredentialEach person signs in');
    expect(person).toContain("Your sign-inNot signed inUntil you sign in, your ships&#x27; calls to attio are refused.Sign in");
    expect(person.indexOf('Addresshttps://mcp.attio.com/mcp') < person.indexOf('Your sign-in') && person.indexOf('Your sign-in') < person.indexOf('Tools')).toBe(true);
    expect(person).toContain('Nobody holds a usable sign-in to attio, so its tools cannot be listed');
    expect(person).not.toContain('The server did not answer');
    expect(turnedAway).toContain('Not signed inThat attio account is another person&#x27;s sign-in in this fleet: sign in as your own.');
    expect(noPerson).toContain('Your sign-inSigning in needs a person ship in Acme.');
  }, 60_000);

  it('shows only managers the broken client and keeps the secret off its detail and Change pages', async () => {
    const prisma = createPrismaClient(gatewayDatabaseUrl);
    const parties = createPrismaPartyStore(prisma);
    const name = 'broken-client';
    const client = { ...ATTIO_CLIENT, clientSecret: 'a-secret-only-the-gateway-knows', brokenAt: '2026-12-13T21:04:00.000Z' };
    await parties.save(anAttioParty({ fleetId: FLEET, name, state: 'commissioning', proxyShipId: null, crewToken: null, credential: { kind: 'personSignIn', client } }));
    await prisma.$disconnect();

    const path = `/outside-parties/${name}`;
    const [manager, reader, change] = await Promise.all([
      fetch(`${address}${path}?fleet=${FLEET}`, { headers: PAGE }).then((response) => response.text()),
      fetch(`${address}${path}?fleet=${FLEET}`, { headers: { ...PAGE, cookie: `aeolus_account_session=${READER_SIGN_IN}` } }).then((response) => response.text()),
      fetch(`${address}${path}/change?fleet=${FLEET}`, { headers: PAGE }).then((response) => response.text()),
    ]);

    expect(manager).toContain('The OAuth client stopped working');
    expect(manager).toContain('Change the client');
    expect(reader).not.toContain('The OAuth client stopped working');
    expect(change).toContain('data-testid="outside-party-change-client"');
    for (const body of [manager, reader, change]) {
      expect(body).not.toContain(client.clientSecret);
    }
  }, 60_000);

  it("shows an approver everyone's sign-ins between their own and the tools, and a person without gateway:approve only their own (decision 0067, M3, scenario 26)", async () => {
    await attioSaved();
    const pageAs = async (signIn: string) => (await fetch(`${address}/outside-parties/attio?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${signIn}` } })).text();

    const [approver, person] = await Promise.all([pageAs(APPROVING_PERSON_SIGN_IN), pageAs(PERSON_SIGN_IN)]);
    const approverText = textOf(approver);

    expect(approver.indexOf('data-testid="outside-party-sign-ins-skeleton"') < approver.indexOf('data-testid="outside-party-sign-ins"')).toBe(true);
    expect(approverText.indexOf('Your sign-in') < approverText.indexOf('Everyone&#x27;s sign-ins') && approverText.indexOf('Everyone&#x27;s sign-ins') < approverText.indexOf('Tools')).toBe(true);
    expect(approverText).toContain("Everyone&#x27;s sign-insattio&#x27;s proxy ship is not commissioned yet");
    expect(person).not.toContain('Everyone&#x27;s sign-ins');
  }, 60_000);

  const rowsOf = (body: string) => body.split('data-testid="tools-table-row"').length - 1;

  it("shows a 50-tool server's tools as a table, behind skeleton rows while the server's tools/list is read (gateway scopes 4.3)", async () => {
    await serverSaved({ name: 'fifty', url: fiftyTools.url, requirements: { party: ['crm:use'], tools: new Map([['update_lead', ['crm:write-leads']]]) } });

    const body = await (await fetch(`${address}/outside-parties/fifty?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${READER_SIGN_IN}` } })).text();

    expect({ isSkeletonFirst: body.indexOf('data-testid="tools-table-skeleton"') < body.indexOf('data-testid="tools-table-row"'), rows: rowsOf(body) }).toEqual({ isSkeletonFirst: true, rows: 50 });
    expect(textOf(body)).toContain('update_lead');
    expect(textOf(body)).toContain('Every tool needscrm:use');
    expect(textOf(body)).toContain('Read only');
    expect(textOf(body)).toContain('Destructive');
  }, 60_000);

  it('shows the table read-only to an account that only reads, and to an approver the fleet cannot say manages the proxy ship, saying why', async () => {
    await serverSaved({ name: 'fifty-read', url: fiftyTools.url, requirements: { tools: new Map() } });
    const pageAs = async (signIn: string) => (await fetch(`${address}/outside-parties/fifty-read?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${signIn}` } })).text();

    const [reading, approving] = await Promise.all([pageAs(READER_SIGN_IN), pageAs(APPROVER_SIGN_IN)]);

    expect([reading, approving].map((body) => ({ rows: rowsOf(body), hasSelect: body.includes('data-testid="tools-table-select"'), hasBulk: body.includes('data-testid="tools-table-set-scopes"') }))).toEqual([
      { rows: 50, hasSelect: false, hasBulk: false },
      { rows: 50, hasSelect: false, hasBulk: false },
    ]);
    expect(textOf(approving)).toContain('You see these read-only: fifty-read&#x27;s proxy ship is not commissioned yet');
  }, 60_000);

  it('shows the scopes kept per tool name when the server does not answer, and says so', async () => {
    await serverSaved({ name: 'fifty-down', url: 'http://127.0.0.1:9/mcp', requirements: { tools: new Map([['update_lead', ['crm:write-leads']], ['delete_lead', ['crm:admin']]]) } });

    const body = await (await fetch(`${address}/outside-parties/fifty-down?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${READER_SIGN_IN}` } })).text();

    expect(rowsOf(body)).toBe(2);
    expect(textOf(body)).toContain('The server did not answer, so this shows the scopes kept per tool name; they can still be changed.');
    expect(textOf(body)).toContain('delete_leadNot known');
  }, 60_000);

  it('shows the header every Aeolus app shows: the fleet in view and Gateway in the title, and the avatar menu', async () => {
    const body = await (await fetch(`${address}/parties?fleet=${FLEET}`, { headers: PAGE })).text();

    expect(body).toContain('title="Fleet: Acme"');
    expect(body).toContain('aria-label="Apps and fleets"');
    expect(body).toMatch(/data-testid="app-switcher-app-name"[^>]*>.*?<span>Gateway<\/span>/);
    expect(body).toContain('data-testid="avatar-menu"');
  });

  it("links Bridge, the outside parties, the parties and Slack of the fleet in view from the header, the page shown current (aeolus-fleet#1120, #1119; gateway scopes 9.6)", async () => {
    const tabs = ['/bridge', '/outside-parties', '/parties', '/slack'];
    // Outside parties shows in Bridge's shell (#191), so the header's pages are the parties and Slack.
    const pages = tabs.slice(2);
    const bodies = await Promise.all(pages.map(async (page) => (await fetch(`${address}${page}?fleet=${FLEET}`, { headers: PAGE })).text()));

    // The desktop header and the phone bar each show the tabs: each tab is read once.
    const tabsOf = (body: string) => [...new Set([...body.matchAll(/<a[^>]*data-testid="frame-tab-[^"]*"[^>]*>/g)].map(([tab]) => tab))].map((tab) => ({ href: /href="([^"]*)"/.exec(tab)?.[1], isCurrent: tab.includes('aria-current="page"') }));

    expect(bodies.map(tabsOf)).toEqual(pages.map((current) => tabs.map((page) => ({ href: `${page}?fleet=${FLEET}`, isCurrent: page === current }))));
  }, 60_000);

  it("shows Bridge's pages in Bridge's shell, its sidebar and the phone's tabs, and not the gateway's top bar, Outside parties and its pages too (aeolus-fleet#1536, #191)", async () => {
    const pages = ['/bridge', '/bridge/basket', '/bridge/stay-aware', '/bridge/done', '/bridge/fleet', '/bridge/settings', '/bridge/settings/routing', '/outside-parties', '/outside-parties/add', '/outside-parties/add-a2a-client', '/outside-parties/add-a2a-agent', '/outside-parties/linear', '/outside-parties/linear/change', '/outside-parties/linear/retire'];
    const bodies = await Promise.all(pages.map(async (page) => (await fetch(`${address}${page}?fleet=${FLEET}`, { headers: PAGE })).text()));

    expect(bodies.map((body) => ({ sidebar: body.includes('data-testid="bridge-sidebar"'), tabs: body.includes('data-testid="bridge-tab-waiting"'), header: body.includes('data-testid="frame-header"') }))).toEqual(
      pages.map(() => ({ sidebar: true, tabs: true, header: false })),
    );
  }, 60_000);

  it("shows the fleet the address names in the header's title, when it is not the first fleet the account may open", async () => {
    const body = await (await fetch(`${address}/parties?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${SECOND_FLEET_SIGN_IN}` } })).text();

    expect(body).toContain('title="Fleet: Acme"');
  }, 60_000);

  it('shows the plain bar when pagasae does not answer the apps and fleets the account may open', async () => {
    const body = await (await fetch(`${address}/parties?fleet=${FLEET}`, { headers: { accept: 'text/html', cookie: `aeolus_account_session=${UNLISTED_SIGN_IN}` } })).text();

    expect({ isPlain: body.includes('data-testid="plain-header"'), hasAvatarMenu: body.includes('data-testid="avatar-menu"') }).toEqual({ isPlain: true, hasAvatarMenu: false });
  }, 60_000);

  it('shows the plain bar to a browser signed in to no account', async () => {
    const body = await (await fetch(`${address}/sign-in/failed`, { headers: { accept: 'text/html' } })).text();

    expect({ isPlain: body.includes('data-testid="plain-header"'), hasAvatarMenu: body.includes('data-testid="avatar-menu"') }).toEqual({ isPlain: true, hasAvatarMenu: false });
  }, 60_000);

  it('sends a page that names no fleet to the same page in the fleet the account may open', async () => {
    const page = await fetch(`${address}/parties`, { headers: PAGE, redirect: 'manual' });

    expect(page.headers.get('location')).toBe(`/parties?fleet=${FLEET}`);
  }, 60_000);

  it('sends a browser signed in to no account to sign in, and back to the page', async () => {
    const page = await fetch(`${address}/outside-parties/add?fleet=${FLEET}`, { headers: { accept: 'text/html' }, redirect: 'manual' });

    expect(page.headers.get('location')).toBe(`/sign-in/start?return_to=${encodeURIComponent(`/outside-parties/add?fleet=${FLEET}`)}`);
  }, 60_000);
});
