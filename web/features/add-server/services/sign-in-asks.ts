/**
 * What the approver's first sign-in asks them to allow (oauth-fixed-clients
 * Q3, Q4, after-sign-in): the scopes kept on the server as the gateway added
 * it, and offline access where Google is asked for it, at the service the
 * client step named.
 */
import { signInProviderOf } from './sign-in-provider';

/** What the approver's sign-in asks them to allow at the service. */
export interface SignInAsks {
  provider: string;
  scopeCount: number;
  isOfflineAccessAsked: boolean;
}

export function signInAsksOf(scopes: { kept: readonly string[]; offered: readonly string[]; isOfflineAccessAsked: boolean } | null, issuer: string | undefined): SignInAsks | null {
  if (scopes === null || issuer === undefined) {
    return null;
  }
  return { provider: signInProviderOf(issuer).name, scopeCount: scopes.kept.length, isOfflineAccessAsked: scopes.isOfflineAccessAsked };
}
