import type { FleetId } from '@aeolus-fleet/common';

import { refuse, type DomainError } from '../shared/errors.js';
import { ok, type Result } from '../shared/result.js';
import type { PartyStore } from './ports.js';
import { shownSignInScopesOf, type ShownSignInScopes } from './shown-party.js';
import { keptScopeOf, storedSignInScopesOf } from './sign-in-scopes.js';

export type ChangeSignInScopesRefusal = DomainError<'NO_SUCH_PARTY' | 'NO_SIGN_IN' | 'SCOPE_NOT_OFFERED' | 'CONFLICT'>;

export type ChangeSignInScopes = (input: { readonly fleetId: FleetId; readonly name: string; readonly keptScopes: readonly string[] }) => Promise<Result<ShownSignInScopes, ChangeSignInScopesRefusal>>;

/**
 * Use case: a person allowed to add servers changes, on a server's page,
 * which scopes of its list each person's sign-in asks for (decision 0067,
 * oauth-fixed-clients Q3). Only scopes from the list are kept; those asked
 * beside it stay. Each next sign-in asks the scopes kept; a grant already
 * held keeps what it was given until its person signs in again. A party
 * replaced under the same name since it was read is left as it is.
 */
export function createChangeSignInScopes(deps: { parties: Pick<PartyStore, 'find' | 'keepSignInScope'> }): ChangeSignInScopes {
  return async ({ fleetId, name, keptScopes }) => {
    const party = await deps.parties.find(fleetId, name);
    if (party === undefined) {
      return refuse('NO_SUCH_PARTY', `No outside party is named ${name}`);
    }
    if (party.kind !== 'mcpServer' || party.credential.kind !== 'personSignIn') {
      return refuse('NO_SIGN_IN', `Nobody signs in to ${name} for themselves`);
    }
    const stored = storedSignInScopesOf(party.credential.client);
    const scope = keptScopeOf(stored, keptScopes);
    if (!scope.isOk) {
      return refuse('SCOPE_NOT_OFFERED', `The server does not list the scope ${scope.error.scope}: only scopes from its list are asked for`);
    }
    const isKept = await deps.parties.keepSignInScope({ fleetId, name }, { requestId: party.requestId, clientId: party.credential.client.clientId, scope: scope.value });
    if (!isKept) {
      return refuse('CONFLICT', `${name} changed while its scopes were changed: open its page again`);
    }
    return ok(shownSignInScopesOf({ ...party.credential.client, scope: scope.value }));
  };
}
