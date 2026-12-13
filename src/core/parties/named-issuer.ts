/**
 * Whether an authorization server's metadata states the issuer the outside
 * server named (RFC 8414 3.3). Equal, or equal up to a lone trailing slash on
 * a URL with no path, as Google names `https://accounts.google.com/` for the
 * issuer `https://accounts.google.com` (design oauth-fixed-clients, Q6). Every
 * other difference refuses.
 */
export function isNamedIssuer(named: string, issuer: string): boolean {
  if (named === issuer) {
    return true;
  }
  const [longer, shorter] = named.length > issuer.length ? [named, issuer] : [issuer, named];
  return longer === `${shorter}/` && URL.canParse(longer) && new URL(longer).pathname === '/';
}
