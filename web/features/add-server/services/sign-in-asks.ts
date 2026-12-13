/**
 * What the approver's first sign-in asks them to allow (oauth-fixed-clients
 * Q3, Q4, after-sign-in): the scopes kept on the server as the gateway added
 * it, and offline access where Google is asked for it, at the service its
 * issuer names.
 */
import { signInProviderOf } from '../../forms/sign-in-provider';

/** What the approver's sign-in asks them to allow at the service. */
export interface SignInAsks {
  provider: string;
  scopeCount: number;
  isOfflineAccessAsked: boolean;
}

export function signInAsksOf(scopes: { kept: readonly string[]; issuer: string; isOfflineAccessAsked: boolean } | null): SignInAsks | null {
  return scopes === null ? null : { provider: signInProviderOf(scopes.issuer).name, scopeCount: scopes.kept.length, isOfflineAccessAsked: scopes.isOfflineAccessAsked };
}
