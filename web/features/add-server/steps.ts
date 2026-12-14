/**
 * The steps of adding a server, as M1 numbers them. A server where each
 * person signs in has no tools to check before someone signs in: Next reads
 * its sign-in, so its OAuth client is chosen knowing what fits
 * (oauth-fixed-clients Q7), and the approver's own sign-in comes last
 * (decision 0067, Q15).
 */
import { SIGN_IN_CREDENTIAL, type AddedCredentialKind } from '../forms/server-credential';

export const CHECKED_STEPS = ['Address', 'Check', 'Owner'] as const;

export const SIGN_IN_STEPS = ['Address', 'Client', 'Owner', 'Sign in'] as const;

/** The steps for a server with this credential. */
export function stepsOf(kind: AddedCredentialKind): typeof CHECKED_STEPS | typeof SIGN_IN_STEPS {
  return kind === SIGN_IN_CREDENTIAL.kind ? SIGN_IN_STEPS : CHECKED_STEPS;
}

/** The form field the client step sends, so its Next checks the client chosen. */
export const CLIENT_STEP = 'client';

/** The form field the scopes kept from the server's list travel in, apart by spaces (oauth-fixed-clients Q3). */
export const SIGN_IN_SCOPES_FIELD = 'signInScopes';
