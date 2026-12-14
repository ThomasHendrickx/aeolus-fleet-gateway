import { CORE_SCOPE_DESCRIPTIONS } from '@aeolus-fleet/common';
import { InlineError, LoadingSkeleton } from '@aeolus-fleet/ui';

import { Suspense } from 'react';

import { inFleet } from '../../../web/lib/gateway-api/page-account';
import { readOf, type SignedInPage } from '../../../web/lib/gateway-api/page-api';
import { ADDED_CREDENTIAL_KINDS, SIGN_IN_CREDENTIAL } from '../../../web/features/forms/server-credential';
import { BUTTONS, CARD } from '../../../web/features/forms/ui/look';
import { outsideAddressOf, PARTY_KINDS, PARTY_STATES, SIDES, type ListedParty } from '../../../web/features/outside-parties/party-kinds';
import { OUTSIDE_PARTIES_PATH, partyPath } from '../../../web/features/outside-parties/paths';
import { StatusBadge } from '@aeolus-fleet/ui';
import { toneIcon } from '../../../web/lib/tone-icons';
import { Tag } from '../../../web/features/outside-parties/ui/tag';
import { AgentNeeds } from '../../../web/features/outside-party/tools-table/ui/agent-needs';
import { approvalOf, ToolsSection } from '../../../web/features/outside-party/tools-table/ui/tools-section';
import { readOwnSignIn } from '../../../web/features/outside-party/hooks/read-own-sign-in';
import { BrokenClientCard } from '../../../web/features/outside-party/ui/broken-client-card';
import type { SignInOutcome } from '../../../web/features/outside-party/own-sign-in';
import { EveryonesSignInsSkeleton } from '../../../web/features/outside-party/ui/everyones-sign-ins';
import { EveryonesSignInsSection } from '../../../web/features/outside-party/ui/everyones-sign-ins-section';
import { Fact } from '../../../web/features/outside-party/ui/fact';
import { OwnSignInCard } from '../../../web/features/outside-party/ui/own-sign-in-card';
import { RepeatableSwitch } from '../../../web/features/outside-party/ui/repeatable-switch';
import { SignInScopesCard } from '../../../web/features/outside-party/ui/sign-in-scopes-card';

/** The scopes that change a party's owner, its scopes, and retire it (0056). */
export const OWNING_SCOPE = 'fleet:owner';
export const GRANTING_SCOPE = 'scopes:grant';
export const RETIRING_SCOPE = 'fleet:manage';

/** The scope that switches a server's tools (aeolus-fleet#1151) and marks an A2A agent (A9). */
export const APPROVING_SCOPE = 'gateway:approve';

/** The way back to the list, in the page's fleet. */
export function Back({ fleetId }: { fleetId: string }) {
  return (
    <a href={inFleet(OUTSIDE_PARTIES_PATH, fleetId)} className="text-muted-foreground hover:text-foreground">
      ← Outside parties
    </a>
  );
}

/** Why the API refused: said in place of the page. */
export function Refusal({ children }: { children: string }) {
  return (
    <div><InlineError title={children} variant="section" /></div>
  );
}

/** What a party's outside address is called on its page. */
const ADDRESS_LABELS: Record<ListedParty['kind'], string> = { mcpServer: 'Address', mcpClient: 'Client id', a2aClient: 'Address', a2aAgent: 'Card address' };

const UNKNOWN = <span className="text-muted-foreground">Not known</span>;

/** The party's head: its name, protocol, side and state. */
export function PartyHead({ party }: { party: ListedParty }) {
  const { protocol, side } = PARTY_KINDS[party.kind];
  const state = PARTY_STATES[party.state];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="text-heading-touch font-semibold max-sm:sr-only">{party.name}</h1>
      <Tag>{protocol}</Tag>
      <Tag>{SIDES[side].one}</Tag>
      <StatusBadge tone={state.tone} icon={toneIcon(state.tone)} label={state.label} look="pill" />
    </div>
  );
}

/**
 * One outside party (design B, screens 12 and 14): its proxy ship's state,
 * then its facts as the fleet holds them, and for an MCP server the tools
 * it lists now as a table, with the switch and the scopes each needs
 * (aeolus-fleet#1151, gateway scopes 4.3); for an A2A agent the scopes it
 * needs and its repeatable mark, a switch for an approver (A9). Each control shows only to an account holding
 * its scope; the API checks it again. A server where each person signs in
 * shows your own sign-in between its facts and its tools (decision 0067, M2),
 * and how a sign-in went when the browser comes back; below it, for an
 * account holding gateway:approve, everyone's sign-ins (M3). Above it, the
 * scopes each sign-in asks for, changed with fleet:manage (oauth-fixed-clients Q3).
 */
export async function OutsideParty({ page, name, outcome }: { page: SignedInPage; name: string; outcome: SignInOutcome | null }) {
  const { api, fleetId, scopes } = page;
  const read = await readOf(api.parties.get.query({ name }));
  if (!read.isOk) {
    return (
      <div className="grid gap-4">
        <Refusal>{read.refusal}</Refusal>
      </div>
    );
  }
  const party = read.value;
  const address = outsideAddressOf(party);
  const isApprover = scopes.includes(APPROVING_SCOPE);
  const isSignIn = party.kind === 'mcpServer' && party.credentialKind === SIGN_IN_CREDENTIAL.kind;
  const [cards, agentNeeds, ownSignIn, listedScopes, signInClient] = await Promise.all([
    party.kind === 'a2aClient' ? readOf(api.parties.cardAddresses.query({ name })) : undefined,
    party.kind === 'a2aAgent' ? Promise.all([readOf(api.parties.scopeRequirements.query({ name })), isApprover ? approvalOf({ api, name }) : { canChange: false, listed: null, reason: null }]) : undefined,
    isSignIn ? readOwnSignIn({ api, fleetId, name }) : undefined,
    isApprover ? readOf(api.parties.listedScopes.query()) : undefined,
    isSignIn && (scopes.includes(RETIRING_SCOPE) || outcome?.serverError === 'invalid_client') ? readOf(api.parties.signInClient.query({ name })) : undefined,
  ]);
  const descriptions = new Map<string, string>([...Object.entries(CORE_SCOPE_DESCRIPTIONS), ...(listedScopes?.isOk === true ? listedScopes.value.scopes.map(({ scope, description }): [string, string] => [scope, description]) : [])]);
  const client = signInClient?.isOk === true ? signInClient.value : null;
  const changeClientUrl = inFleet(partyPath(party.name, 'change'), fleetId) + '#oauth-client';
  const canChangeClient = scopes.includes(RETIRING_SCOPE);
  const ownCard = ownSignIn === undefined ? null : <OwnSignInCard fleetId={fleetId} party={party.name} read={ownSignIn} outcome={outcome} now={new Date()} {...(party.kind === 'mcpServer' && party.signInScopes !== null ? { issuer: party.signInScopes.issuer, address: party.url, ...(client === null ? {} : { client }), ...(canChangeClient ? { changeClientUrl } : {}) } : {})} />;
  if (client?.brokenAt != null && party.kind === 'mcpServer' && party.signInScopes !== null) {
    return (
      <div className="grid max-w-160 gap-3">
        <h1 className="text-heading-touch font-semibold max-sm:sr-only">{name}</h1>
        <BrokenClientCard client={client} issuer={party.signInScopes.issuer} changeClientUrl={changeClientUrl} />
      </div>
    );
  }
  if (ownSignIn?.kind === 'read' && ((outcome?.kind === 'failed' && outcome.serverError === 'invalid_client') || (outcome?.kind === 'cancelled' && outcome.serverError === 'access_denied'))) {
    return (
      <div className="grid max-w-160 gap-3">
        <h1 className="text-heading-touch font-semibold max-sm:sr-only">{name}</h1>
        {ownCard}
      </div>
    );
  }
  const change = (
    <a href={inFleet(partyPath(party.name, 'change'), fleetId)} className="text-primary hover:underline" data-testid="outside-party-change">
      Change
    </a>
  );
  return (
    <div className="grid gap-4">
      <PartyHead party={party} />
      <dl className={`${CARD} grid gap-3`}>
        <Fact label="Proxy ship">{party.proxyShipName ?? UNKNOWN}</Fact>
        <Fact label="Owner">
          {party.ownerName ?? UNKNOWN}
          {scopes.includes(OWNING_SCOPE) ? change : null}
        </Fact>
        <Fact label="Scopes">
          {party.scopes === null
            ? UNKNOWN
            : party.scopes.map((scope) => <Tag key={scope}>{descriptions.get(scope) ?? scope}</Tag>)}
          {scopes.includes(GRANTING_SCOPE) ? change : null}
        </Fact>
        {party.kind === 'mcpServer' || party.kind === 'a2aAgent' ? <Fact label="Credential">{ADDED_CREDENTIAL_KINDS.find(({ kind }) => kind === party.credentialKind)?.label}</Fact> : null}
        {client !== null && canChangeClient && client.brokenAt === null && outcome?.serverError !== 'invalid_client' ? (
          <Fact label="OAuth client">
            <span className="break-all font-mono">{client.clientId}</span>
            <a href={changeClientUrl} className="text-primary hover:underline">Change the client</a>
          </Fact>
        ) : null}
        {address === null ? null : (
          <Fact label={ADDRESS_LABELS[party.kind]}>
            <span className="font-mono">{address}</span>
          </Fact>
        )}
        {party.kind === 'a2aAgent' ? (
          <>
            <Fact label="Messages at once">{party.concurrencyLimit}</Fact>
            <Fact label="Needs">
              {agentNeeds === undefined ? null : agentNeeds[0].isOk ? (
                <AgentNeeds fleetId={fleetId} party={party.name} version={agentNeeds[0].value.version} scopes={agentNeeds[0].value.party} listed={agentNeeds[1].listed} canChange={agentNeeds[1].canChange} />
              ) : (
                <span className="text-muted-foreground">{agentNeeds[0].refusal}</span>
              )}
            </Fact>
            <Fact label="Repeatable">
              {scopes.includes(APPROVING_SCOPE) ? <RepeatableSwitch fleetId={fleetId} party={party.name} isRepeatable={party.isRepeatable} /> : <Tag>{party.isRepeatable ? 'Repeatable' : 'Not repeatable'}</Tag>}
            </Fact>
          </>
        ) : null}
      </dl>
      {party.kind === 'mcpServer' && party.signInScopes !== null && party.signInScopes.offered.length > 0 ? (
        // Changed with fleet:manage, as adding the server needs (oauth-fixed-clients Q3).
        <SignInScopesCard fleetId={fleetId} party={party.name} scopes={party.signInScopes} canChange={scopes.includes(RETIRING_SCOPE)} />
      ) : null}
      {ownCard}
      {isSignIn && isApprover ? (
        <Suspense fallback={<EveryonesSignInsSkeleton party={party.name} />}>
          <EveryonesSignInsSection api={api} fleetId={fleetId} name={party.name} />
        </Suspense>
      ) : null}
      {party.kind === 'mcpServer' ? (
        <section className={`${CARD} grid gap-3`} data-testid="outside-party-tools">
          <h2 className="text-section font-semibold">Tools</h2>
          <p className="text-muted-foreground">
            The fleet may call only the tools switched on, and a calling ship must hold every scope a tool needs; every ship that may reach {party.name} reaches the same tools. {isApprover ? null : 'Changing them needs gateway:approve.'}
          </p>
          <Suspense fallback={<div data-testid="tools-table-skeleton"><LoadingSkeleton variant="table" rows={8} label={`Reading the tools ${party.name} lists`} /></div>}>
            <ToolsSection api={api} fleetId={fleetId} name={party.name} isApprover={isApprover} isSignIn={isSignIn} />
          </Suspense>
        </section>
      ) : null}
      {cards === undefined ? null : (
        <section className={`${CARD} grid gap-2`} data-testid="outside-party-cards">
          <h2 className="flex justify-between text-section font-semibold">
            <span>Card addresses</span>
            {cards.isOk ? <span>{cards.value.addresses.length}</span> : null}
          </h2>
          <p className="text-muted-foreground">One per ship its proxy ship reaches now. Its owner hands them to the client.</p>
          {!cards.isOk ? (
            <p className="text-muted-foreground">{cards.refusal}</p>
          ) : cards.value.addresses.length === 0 ? (
            <p className="text-muted-foreground">It reaches no ship now.</p>
          ) : (
            <ul className="grid gap-1">
              {cards.value.addresses.map((address) => (
                <li key={address} className="break-all font-mono text-code">
                  {address}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {scopes.includes(RETIRING_SCOPE) ? (
        <div>
          <a className={BUTTONS.secondary} href={inFleet(partyPath(party.name, 'retire'), fleetId)} data-testid="outside-party-retire">
            Retire {party.name}…
          </a>
        </div>
      ) : null}
    </div>
  );
}
