/**
 * Whether a person's sign-in asks its authorization server for offline
 * access by access type (oauth-fixed-clients Q4). Google gives a refresh
 * token only for `access_type=offline`, and again only with
 * `prompt=consent`, and lists no `offline_access` scope, so without them its
 * grant ends with its first access token. Asked of Google's issuer only,
 * taken as Q6 takes an issuer: equal up to a lone trailing slash.
 */
import { isNamedIssuer } from '../parties/named-issuer.js';

const GOOGLE_ISSUER = 'https://accounts.google.com';

export function isOfflineAccessAskedOf(issuer: string): boolean {
  return isNamedIssuer(GOOGLE_ISSUER, issuer);
}
