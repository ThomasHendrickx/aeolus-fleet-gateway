/**
 * The outside scopes each person's sign-in asks for (decision 0067,
 * oauth-fixed-clients Q3). The server's list starts from the spec's
 * default: the 401's scope, else every scope the server names, with
 * offline_access and openid when the authorization server lists them. The
 * person adding the server keeps scopes from that list, and nothing outside
 * it is asked for. Beside the list, openid and email from the issuer's
 * OpenID metadata name the outside account when the authorization server
 * lists no scopes, as Google's (Q5); they are not the person's to untick.
 */
import { err, ok, type Result } from '../shared/result.js';
import type { SignInClient } from '../vault/credential.js';
import type { DiscoveredSignIn } from './ports.js';

/** The scopes the list adds when the authorization server lists them: a refresh token, and the outside account's subject. */
const LISTED_ADDED_SCOPES = ['offline_access', 'openid'];

/** The scopes added beside the list when only the issuer's OpenID metadata lists them (Q5). */
const OPEN_ID_SCOPES = ['openid', 'email'];

/** The server's list, and the scopes every sign-in asks beside it. */
export interface SignInScopes {
  readonly offered: readonly string[];
  readonly added: readonly string[];
}

export interface ScopeNotOffered {
  readonly kind: 'notOffered';
  readonly scope: string;
}

export function signInScopesOf(discovered: DiscoveredSignIn): SignInScopes {
  const asked = discovered.challengeScope === null ? [...discovered.resourceScopes] : discovered.challengeScope.split(' ').filter((scope) => scope !== '');
  if (discovered.serverScopes.length === 0) {
    return { offered: asked, added: OPEN_ID_SCOPES.filter((scope) => discovered.openIdScopes.includes(scope) && !asked.includes(scope)) };
  }
  return { offered: [...asked, ...LISTED_ADDED_SCOPES.filter((scope) => discovered.serverScopes.includes(scope) && !asked.includes(scope))], added: [] };
}

/** The scope a sign-in asks for: the scopes kept, every one listed when none were kept by choice, in the list's order, with those added beside it. */
export function keptScopeOf(scopes: SignInScopes, kept: readonly string[] | undefined): Result<string, ScopeNotOffered> {
  const notOffered = kept?.find((scope) => !scopes.offered.includes(scope));
  if (notOffered !== undefined) {
    return err({ kind: 'notOffered', scope: notOffered });
  }
  const asked = kept === undefined ? scopes.offered : scopes.offered.filter((scope) => kept.includes(scope));
  return ok([...asked, ...scopes.added].join(' '));
}

/** A party's scopes as its client keeps them: the list, the scopes kept from it, and those asked beside it. */
export function storedSignInScopesOf(client: Pick<SignInClient, 'offeredScopes' | 'scope'>): SignInScopes & { readonly kept: readonly string[] } {
  const asked = client.scope.split(' ').filter((scope) => scope !== '');
  return { offered: client.offeredScopes, kept: asked.filter((scope) => client.offeredScopes.includes(scope)), added: asked.filter((scope) => !client.offeredScopes.includes(scope)) };
}
