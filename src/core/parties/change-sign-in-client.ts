import type { FleetId, ShipId } from '@aeolus-fleet/common';

import { CLIENT_CHANGED } from '../party-grants/party-grant.js';
import type { TellSignInNeeded } from '../party-grants/tell-sign-in-needed.js';
import type { Clock } from '../shared/clock.js';
import { refuse, type DomainError } from '../shared/errors.js';
import { ok, type Result } from '../shared/result.js';
import type { SignInClient, TokenEndpointAuthMethod } from '../vault/credential.js';
import type { PartyStore } from './ports.js';

interface ClientTarget {
  readonly fleetId: FleetId;
  readonly name: string;
}

export type ReplaceSignInClient = (change: ClientTarget & { readonly requestId: string; readonly previous: SignInClient; readonly client: SignInClient; readonly at: Date }) => Promise<{ ended: readonly ShipId[] } | null>;

export type ChangeSignInClient = (change: ClientTarget & { readonly clientId: string; readonly clientSecret: string | null; readonly tokenEndpointAuthMethod: TokenEndpointAuthMethod }) => Promise<Result<undefined, DomainError<'NO_SIGN_IN' | 'SIGN_IN_CHECK_FAILED' | 'CONFLICT'>>>;

/** Supply a new credential for the same issuer, preserving grants only when the client id stays the same. */
export function createChangeSignInClient(deps: {
  find: PartyStore['find'];
  replace: ReplaceSignInClient;
  check: (input: { url: string; client: SignInClient }) => Promise<boolean>;
  tellSignInNeeded: TellSignInNeeded;
  newRevision: () => string;
  clock: Clock;
}): ChangeSignInClient {
  return async ({ fleetId, name, clientId, clientSecret, tokenEndpointAuthMethod }) => {
    const party = await deps.find(fleetId, name);
    if (party?.kind !== 'mcpServer' || party.credential.kind !== 'personSignIn') {
      return refuse('NO_SIGN_IN', `Nobody signs in to ${name} for themselves`);
    }
    const previous = party.credential.client;
    const client: SignInClient = {
      issuer: previous.issuer,
      authorizationEndpoint: previous.authorizationEndpoint,
      tokenEndpoint: previous.tokenEndpoint,
      revocationEndpoint: previous.revocationEndpoint,
      revocationEndpointAuthMethods: previous.revocationEndpointAuthMethods,
      isIssuerInResponse: previous.isIssuerInResponse,
      resource: previous.resource,
      offeredScopes: previous.offeredScopes,
      scope: previous.scope,
      source: 'fixed',
      isGatewayOwned: false,
      clientId: clientId.trim(),
      clientSecret,
      tokenEndpointAuthMethod,
      registrationClientUri: null,
      registrationAccessToken: null,
      revision: deps.newRevision(),
    };
    if (!(await deps.check({ url: party.url, client }))) {
      return refuse('SIGN_IN_CHECK_FAILED', 'Check the client id, authentication method and secret against the authorization server. Then try again.');
    }
    const at = deps.clock.now();
    const changed = await deps.replace({ fleetId, name, requestId: party.requestId, previous, client, at });
    if (changed === null) {
      return refuse('CONFLICT', `${name} changed while you were changing its client. Open its page again.`);
    }
    for (const personShipId of changed.ended) {
      await deps.tellSignInNeeded({ fleetId, party: name, personShipId, lost: { at, why: CLIENT_CHANGED } });
    }
    return ok(undefined);
  };
}
