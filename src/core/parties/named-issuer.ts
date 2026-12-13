/**
 * Whether an authorization server's metadata states the issuer the outside
 * server named (RFC 8414 3.3). Equal, or equal up to a lone trailing slash on
 * a URL with no path, as Google names `https://accounts.google.com/` for the
 * issuer `https://accounts.google.com` (design oauth-fixed-clients, Q6). The
 * shorter is read as written, not parsed: it must end at its authority, so a
 * slash after a path, a query or a fragment, or a path that only normalizes
 * to the root, still refuses. Every other difference refuses.
 */

/** A URL as written that is a scheme and an authority and nothing after it. */
const BARE_AUTHORITY = /^https?:\/\/[^/?#\\]+$/i;

export function isNamedIssuer(named: string, issuer: string): boolean {
  if (named === issuer) {
    return true;
  }
  const [longer, shorter] = named.length > issuer.length ? [named, issuer] : [issuer, named];
  return longer === `${shorter}/` && BARE_AUTHORITY.test(shorter);
}
