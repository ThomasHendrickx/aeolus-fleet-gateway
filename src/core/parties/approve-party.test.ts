import { beforeEach, describe, expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID, memoryConnectionStore } from '../../../test/support/fleet-fakes.js';
import { plainHasher } from '../../../test/support/memory-installation.js';
import { OWNER_SHIP_ID, PROXY_SHIP_ID, fakeProxyShipFleet, memoryPartyStore } from '../../../test/support/party-fakes.js';
import type { McpServerCredential } from '../vault/credential.js';
import { createApproveParty } from './approve-party.js';

/** Outside parties are on for every fleet here. */
const isServing = () => Promise.resolve(true);

const AT = new Date('2026-10-18T13:00:00.000Z');
const CRM_URL = 'https://crm.example.com/mcp';
const BEARER: McpServerCredential = { kind: 'bearer', token: 'crm-token' };

let fleet: ReturnType<typeof fakeProxyShipFleet>;
let parties: ReturnType<typeof memoryPartyStore>;
let connections: ReturnType<typeof memoryConnectionStore>;
let approve: ReturnType<typeof createApproveParty>;

beforeEach(async () => {
  fleet = fakeProxyShipFleet();
  parties = memoryPartyStore();
  connections = memoryConnectionStore();
  await connections.save({ fleetId: FLEET_ID, shipId: SHIP_ID, name: 'gateway', crewToken: 'aeolus_ct_v1_gateway', crewedAt: AT });
  approve = createApproveParty({ connections, parties, door: fleet.door, hasher: plainHasher, servesOutsideParties: isServing, clock: { now: () => AT } });
});

function anApproval(overrides: Partial<Parameters<typeof approve>[0]> = {}): Parameters<typeof approve>[0] {
  return { operatorFleetId: FLEET_ID, requestId: 'a-1', name: 'crm', url: CRM_URL, credential: BEARER, ownerShipId: OWNER_SHIP_ID, scopes: [], concurrencyLimit: 4, toolSwitches: null, ...overrides };
}

describe('argo approves an outside MCP server as a party (interop I-5)', () => {
  it("is refused while the fleet's outside parties are off, commissioning nothing (interop I-3)", async () => {
    const off = createApproveParty({ connections, parties, door: fleet.door, hasher: plainHasher, servesOutsideParties: () => Promise.resolve(false), clock: { now: () => AT } });

    await expect(off(anApproval())).resolves.toMatchObject({ isOk: false, error: { kind: 'OUTSIDE_PARTIES_OFF' } });
    expect({ commissioned: fleet.state.commissioned, parties: parties.held.size }).toEqual({ commissioned: [], parties: 0 });
  });

  it('commissions its app proxy ship with the owner argo picked, under the approval as its key', async () => {
    await approve(anApproval());

    expect(fleet.state.commissioned).toEqual([{ name: 'crm', type: 'mcp-server', owner: OWNER_SHIP_ID, idempotencyKey: 'a-1', scopes: [] }]);
  });

  it('crews the proxy ship and keeps its crew token and the credential in the vault', async () => {
    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: true, value: { name: 'crm', state: 'crewed', proxyShipId: PROXY_SHIP_ID } });
    await expect(parties.find(FLEET_ID, 'crm')).resolves.toMatchObject({ state: 'crewed', crewToken: 'aeolus_ct_v1_proxy', credential: BEARER, url: CRM_URL, concurrencyLimit: 4 });
  });

  it('keeps the tool switches the approver chose (aeolus-fleet#1151)', async () => {
    const switches = new Map([['list_contacts', true], ['create_deal', false]]);

    await approve(anApproval({ toolSwitches: switches }));

    await expect(parties.find(FLEET_ID, 'crm')).resolves.toMatchObject({ toolSwitches: switches });
  });

  it('tells the same approval with other tool switches from a repeat, and refuses it', async () => {
    await approve(anApproval({ toolSwitches: new Map([['create_deal', false]]) }));

    await expect(approve(anApproval({ toolSwitches: new Map([['create_deal', true]]) }))).resolves.toMatchObject({ isOk: false, error: { kind: 'PARTY_EXISTS' } });
  });

  it('answers the party without its credential or crew token', async () => {
    const approved = await approve(anApproval());

    expect(approved.isOk && Object.keys(approved.value).sort()).toEqual(['concurrencyLimit', 'credentialKind', 'kind', 'name', 'proxyShipId', 'signInScopes', 'state', 'url']);
  });

  it('answers a repeated approval with the party, commissioning nothing again', async () => {
    await approve(anApproval());

    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: true, value: { state: 'crewed', proxyShipId: PROXY_SHIP_ID } });
    expect(fleet.state.commissioned).toHaveLength(1);
  });

  it('refuses another approval for a name a party holds', async () => {
    await approve(anApproval());

    await expect(approve(anApproval({ requestId: 'a-2', url: 'https://other.example.com/mcp' }))).resolves.toMatchObject({ isOk: false, error: { kind: 'PARTY_EXISTS' } });
  });

  it('refuses while the gateway is not connected to the fleet, keeping nothing', async () => {
    await connections.drop(FLEET_ID);

    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: false, error: { kind: 'NOT_CONNECTED' } });
    expect(parties.held.size).toBe(0);
  });

  it('refuses an owner the fleet refuses, keeping nothing, so argo may approve it again', async () => {
    await expect(approve(anApproval({ ownerShipId: 'shp_01m3tbfspe96yf1rnr4ank9bad' }))).resolves.toMatchObject({ isOk: false, error: { kind: 'COMMISSION_REFUSED' } });
    expect(parties.held.size).toBe(0);
  });
});

describe('an approval the fleet did not answer', () => {
  it('keeps the party commissioning, and the same approval again finishes it with the same key', async () => {
    fleet.state.isAnswering = false;
    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: false, error: { kind: 'FLEET_UNAVAILABLE' } });
    await expect(parties.find(FLEET_ID, 'crm')).resolves.toMatchObject({ state: 'commissioning' });

    fleet.state.isAnswering = true;

    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: true, value: { state: 'crewed' } });
    expect(fleet.state.commissioned).toHaveLength(1);
  });

  it('whose commission was stored and its answer lost leaves the ship awaiting crew: its secret was shown once', async () => {
    fleet.state.isLosingNextAnswer = true;
    await approve(anApproval());

    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: true, value: { state: 'awaitingCrew', proxyShipId: PROXY_SHIP_ID } });
    expect(fleet.state.commissioned).toHaveLength(1);
  });

  it('keeps the secret while its register is not answered, and crews the ship when approved again', async () => {
    fleet.state.isRegisterAnswering = false;
    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: false, error: { kind: 'FLEET_UNAVAILABLE' } });
    await expect(parties.find(FLEET_ID, 'crm')).resolves.toMatchObject({ state: 'awaitingCrew', proxyShipId: PROXY_SHIP_ID });
    fleet.state.isRegisterAnswering = true;

    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: true, value: { state: 'crewed' } });
    await expect(parties.find(FLEET_ID, 'crm')).resolves.toMatchObject({ secret: null, crewToken: 'aeolus_ct_v1_proxy' });
  });
});

describe("the gateway writes what it checked about the server's proxy ship (decision 0059)", () => {
  it('writes the host it reached the server at over TLS, as the gateway, once the proxy ship is crewed', async () => {
    await approve(anApproval());

    expect(fleet.state.verified.get(PROXY_SHIP_ID)).toEqual({ crewToken: 'aeolus_ct_v1_gateway', facts: [{ checked: 'tlsHost', value: 'crm.example.com' }] });
  });

  it('writes nothing for a server reached without TLS', async () => {
    await approve(anApproval({ url: 'http://127.0.0.1:4100/mcp' }));

    expect(fleet.state.verified.size).toBe(0);
  });

  it('writes nothing while the proxy ship awaits crew', async () => {
    fleet.state.isRegisterAnswering = false;
    await approve(anApproval());

    expect(fleet.state.verified.size).toBe(0);
  });

  it('crews the party all the same when the fleet refuses the facts, and writes them when approved again', async () => {
    fleet.state.isVerifyRefused = true;
    await expect(approve(anApproval())).resolves.toMatchObject({ isOk: true, value: { state: 'crewed' } });
    fleet.state.isVerifyRefused = false;

    await approve(anApproval());

    expect(fleet.state.verified.get(PROXY_SHIP_ID)).toMatchObject({ facts: [{ checked: 'tlsHost', value: 'crm.example.com' }] });
  });
});
