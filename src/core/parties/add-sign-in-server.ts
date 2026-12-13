import type { FleetId } from '@aeolus-fleet/common';

import type { PartySignIns } from '../party-grants/ports.js';
import { refuse, type DomainError } from '../shared/errors.js';
import type { Clock } from '../shared/clock.js';
import { ok, type Err, type Result } from '../shared/result.js';
import type { SignInClient, TokenEndpointAuthMethod, UrlClientMode } from '../vault/credential.js';
import type { ApproveParty, ApprovePartyRefusal } from './approve-party.js';
import type { AuthorizationServers, ClientSecretDrafts, DiscoveredSignIn, PartyStore } from './ports.js';
import { discoverSignIn } from './discover-sign-in.js';
import type { ShownParty } from './shown-party.js';
import { checkClientChoice, type ClientChoiceRefusal } from './sign-in-offer.js';

/** The scopes a sign-in adds when the authorization server lists them: a refresh token, and the outside account's subject (Q8, Q13). */
const ADDED_SCOPES = ['offline_access', 'openid'];

export type AddSignInServerRefusal =
  | ApprovePartyRefusal
  | DomainError<'SERVER_UNREACHABLE' | 'NO_AUTHORIZATION_SERVER' | 'SIGN_IN_CHECK_FAILED' | 'NO_DYNAMIC_REGISTRATION' | 'REGISTRATION_REFUSED'>;

/** The explicitly selected identity, with automatic registration as the default. */
export type SignInClientChoice =
  | { readonly source: 'automatic' }
  | { readonly source: 'url'; readonly mode: UrlClientMode }
  | {
      readonly source: 'fixed';
      readonly clientId: string;
      readonly clientSecret: string | null;
      /** The draft the client step kept the secret in, in the secret's place (oauth-fixed-clients Q1). */
      readonly clientSecretDraftId?: string;
      readonly tokenEndpointAuthMethod: TokenEndpointAuthMethod;
    };

export type AddSignInServer = (input: Omit<Parameters<ApproveParty>[0], 'credential'> & { readonly client?: SignInClientChoice }) => Promise<Result<ShownParty, AddSignInServerRefusal>>;

/** The scopes a sign-in adds when only the issuer's OpenID metadata lists them, so the outside account is named, as Google's (oauth-fixed-clients Q5). */
const ADDED_OPEN_ID_SCOPES = ['openid', 'email'];

/**
 * The outside scopes each person's sign-in asks for (Q8): the 401's, else
 * every scope the server lists, with offline_access and openid when the
 * authorization server lists them; when it lists none, openid and email
 * when the issuer's OpenID metadata lists them (oauth-fixed-clients Q5).
 */
function scopeOf(discovered: DiscoveredSignIn): string {
  const asked = discovered.challengeScope === null ? [...discovered.resourceScopes] : discovered.challengeScope.split(' ');
  const [listed, addable] = discovered.serverScopes.length === 0 ? [discovered.openIdScopes, ADDED_OPEN_ID_SCOPES] : [discovered.serverScopes, ADDED_SCOPES];
  const added = addable.filter((scope) => listed.includes(scope) && !asked.includes(scope));
  return [...asked, ...added].join(' ');
}

/** What a refused registration names next: the choices that need none, never switched to by themselves (section 6, U4; decision 0074). */
const OTHER_CHOICES = 'Go back to the client and choose a supplied client or a gateway URL.';

/** The refusal a client choice that does not fit the sign-in answers; it names the choices that may fit, never switching to one (decision 0074). */
function refusalOf(signIn: DiscoveredSignIn, refusal: ClientChoiceRefusal): Err<DomainError<'NO_DYNAMIC_REGISTRATION' | 'SIGN_IN_CHECK_FAILED'>> {
  switch (refusal.kind) {
    case 'noDynamicRegistration':
      return refuse('NO_DYNAMIC_REGISTRATION', `The authorization server ${signIn.issuer} offers no dynamic registration: choose a supplied client or a gateway URL`);
    case 'noFormSecretRegistration':
      return refuse('SIGN_IN_CHECK_FAILED', 'The authorization server does not support client_secret_post registration.');
    case 'noClientId':
    case 'noClientSecret':
    case 'secretForPublicClient':
      return refuse('SIGN_IN_CHECK_FAILED', 'Supply a dedicated client id, with a secret only for form-secret or Basic authentication.');
    case 'methodNotStated':
    case 'urlNotStated':
      return refuse('SIGN_IN_CHECK_FAILED', 'The authorization server does not support the selected client authentication method.');
    case 'documentNotStated':
      return refuse('SIGN_IN_CHECK_FAILED', 'The authorization server does not advertise client metadata document support. Choose another client option or check the service configuration.');
  }
}

/**
 * Use case: an approver adds an outside MCP server that takes only an OAuth
 * sign-in (decision 0067). The gateway finds its authorization server,
 * checks it states PKCE S256, obtains the explicitly selected automatic,
 * supplied or gateway URL client bound to its issuer, then approves the party with
 * that client as its credential: its proxy ship is commissioned and crewed,
 * unstated until a person signs in. A refused check keeps nothing. The same
 * addition again finds the party it kept, and registers no second client.
 */
export function createAddSignInServer(deps: {
  approveParty: ApproveParty;
  parties: PartyStore;
  servers: AuthorizationServers;
  signIns: Pick<PartySignIns, 'deleteClient'>;
  servesOutsideParties: (fleetId: FleetId) => Promise<boolean>;
  drafts: ClientSecretDrafts;
  clock: Clock;
  /** Where the outside authorization server sends each person back after their sign-in. */
  redirectUri: string;
  /** Allocate a distinct public URL under the configured gateway address. */
  newUrlClientId: () => string;
}): AddSignInServer {
  const approve: ApproveParty = async (input) => {
    const result = await deps.approveParty(input);
    if (result.isOk || result.error.kind !== 'COMMISSION_REFUSED' || input.credential.kind !== 'personSignIn') {
      return result;
    }
    const { client } = input.credential;
    const { registrationClientUri, registrationAccessToken } = client;
    if (client.source !== 'automatic' || !client.isGatewayOwned || registrationClientUri === null || registrationAccessToken === null) {
      return result;
    }
    const deleted = await deps.signIns.deleteClient({ ...client, registrationClientUri, registrationAccessToken });
    return deleted.isOk ? result : refuse('COMMISSION_REFUSED', `${result.error.message}. The automatically registered client deletion failed; remote cleanup is incomplete.`);
  };
  /** The choice with its draft's secret in place of the draft: only a draft kept for this fleet, server and client id, before it expires. */
  const draftedChoiceOf = async (choice: SignInClientChoice, at: { fleetId: FleetId; url: string }): Promise<Result<SignInClientChoice, DomainError<'SIGN_IN_CHECK_FAILED'>>> => {
    if (choice.source !== 'fixed' || choice.clientSecretDraftId === undefined) {
      return ok(choice);
    }
    const { clientSecretDraftId, ...supplied } = choice;
    const draft = await deps.drafts.find(at.fleetId, { draftId: clientSecretDraftId, at: deps.clock.now() });
    if (draft?.url !== at.url || draft.clientId !== supplied.clientId) {
      return refuse('SIGN_IN_CHECK_FAILED', 'The client secret is no longer held: go back to the client and enter it again.');
    }
    return ok({ ...supplied, clientSecret: draft.clientSecret });
  };
  return async (input) => {
    const { operatorFleetId: fleetId, name, url, requestId } = input;
    if (!(await deps.servesOutsideParties(fleetId))) {
      return refuse('OUTSIDE_PARTIES_OFF', "This fleet's outside parties are off: turn them on first");
    }
    const earlier = await deps.parties.find(fleetId, name);
    if (earlier) {
      if (earlier.kind === 'mcpServer' && earlier.credential.kind === 'personSignIn' && earlier.requestId === requestId) {
        return approve({ ...input, credential: earlier.credential });
      }
      return refuse('PARTY_EXISTS', `A party named ${name} was approved already`);
    }

    const discovered = await discoverSignIn(deps.servers, url);
    if (!discovered.isOk) {
      return discovered;
    }
    const signIn = discovered.value;
    const drafted = await draftedChoiceOf(input.client ?? { source: 'automatic' }, { fleetId, url });
    if (!drafted.isOk) {
      return drafted;
    }
    const choice = drafted.value;
    const checked = checkClientChoice(signIn, choice);
    if (!checked.isOk) {
      return refusalOf(signIn, checked.error);
    }
    if (choice.source === 'url') {
      const client: SignInClient = {
        source: 'url',
        urlMode: choice.mode,
        isGatewayOwned: true,
        clientId: deps.newUrlClientId(),
        clientSecret: null,
        tokenEndpointAuthMethod: 'none',
        issuer: signIn.issuer,
        authorizationEndpoint: signIn.authorizationEndpoint,
        tokenEndpoint: signIn.tokenEndpoint,
        revocationEndpoint: signIn.revocationEndpoint,
        revocationEndpointAuthMethods: signIn.revocationEndpointAuthMethods,
        isIssuerInResponse: signIn.isIssuerInResponse,
        registrationClientUri: null,
        registrationAccessToken: null,
        resource: signIn.resource,
        scope: scopeOf(signIn),
      };
      return approve({ ...input, credential: { kind: 'personSignIn', client } });
    }
    if (choice.source === 'fixed') {
      const client: SignInClient = {
        ...choice,
        urlMode: null,
        isGatewayOwned: false,
        issuer: signIn.issuer,
        authorizationEndpoint: signIn.authorizationEndpoint,
        tokenEndpoint: signIn.tokenEndpoint,
        revocationEndpoint: signIn.revocationEndpoint,
        revocationEndpointAuthMethods: signIn.revocationEndpointAuthMethods,
        isIssuerInResponse: signIn.isIssuerInResponse,
        registrationClientUri: null,
        registrationAccessToken: null,
        resource: signIn.resource,
        scope: scopeOf(signIn),
      };
      const approved = await approve({ ...input, credential: { kind: 'personSignIn', client } });
      // The draft ends once the server is added; a refusal keeps it, so the person can try again.
      if (approved.isOk && input.client?.source === 'fixed' && input.client.clientSecretDraftId !== undefined) {
        await deps.drafts.end(fleetId, input.client.clientSecretDraftId);
      }
      return approved;
    }
    if (signIn.registrationEndpoint === null) {
      return refusalOf(signIn, { kind: 'noDynamicRegistration' });
    }
    const scope = scopeOf(signIn);
    const registered = await deps.servers.register(signIn.registrationEndpoint, { clientName: `Aeolus: ${name}`, redirectUri: deps.redirectUri, scope });
    if (!registered.isOk) {
      return refuse('REGISTRATION_REFUSED', `The authorization server ${signIn.issuer} refused the registration: ${registered.error.reason}. ${OTHER_CHOICES}`);
    }
    if (!signIn.tokenEndpointAuthMethods.includes(registered.value.tokenEndpointAuthMethod)) {
      return refuse('REGISTRATION_REFUSED', `The registered authentication method is not supported by the discovered authorization server. ${OTHER_CHOICES}`);
    }
    const client: SignInClient = {
      source: 'automatic',
      urlMode: null,
      isGatewayOwned: true,
      revocationEndpointAuthMethods: signIn.revocationEndpointAuthMethods,
      issuer: signIn.issuer,
      authorizationEndpoint: signIn.authorizationEndpoint,
      tokenEndpoint: signIn.tokenEndpoint,
      revocationEndpoint: signIn.revocationEndpoint,
      isIssuerInResponse: signIn.isIssuerInResponse,
      ...registered.value,
      resource: signIn.resource,
      scope,
    };
    return approve({ ...input, credential: { kind: 'personSignIn', client } });
  };
}
