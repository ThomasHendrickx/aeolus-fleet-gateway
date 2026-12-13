import { refuse, type DomainError } from '../shared/errors.js';
import { ok, type Result } from '../shared/result.js';
import type { AuthorizationServers, DiscoveredSignIn } from './ports.js';

/** The PKCE method the gateway signs in with; an authorization server that does not state it is refused (MCP authorization). */
const PKCE_METHOD = 'S256';

export type DiscoverSignInRefusal = DomainError<'SERVER_UNREACHABLE' | 'NO_AUTHORIZATION_SERVER' | 'SIGN_IN_CHECK_FAILED'>;

/** An outside server's sign-in, found from its protected resource and checked to state PKCE S256, or why it was not (decision 0067). */
export async function discoverSignIn(servers: AuthorizationServers, url: string): Promise<Result<DiscoveredSignIn, DiscoverSignInRefusal>> {
  const discovered = await servers.discover(url);
  if (!discovered.isOk) {
    switch (discovered.error.kind) {
      case 'unreachable':
        return refuse('SERVER_UNREACHABLE', `The MCP server could not be reached: ${discovered.error.reason}`);
      case 'noAuthorizationServer':
        return refuse('NO_AUTHORIZATION_SERVER', `The server states no authorization server: ${discovered.error.reason}`);
      case 'noServerMetadata':
        return refuse('SIGN_IN_CHECK_FAILED', `The authorization server failed its check: ${discovered.error.reason}`);
    }
  }
  const signIn = discovered.value;
  if (!signIn.codeChallengeMethods.includes(PKCE_METHOD)) {
    return refuse('SIGN_IN_CHECK_FAILED', `The authorization server ${signIn.issuer} does not state PKCE ${PKCE_METHOD}`);
  }
  return ok(signIn);
}
