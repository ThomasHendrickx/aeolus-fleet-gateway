import { isNearItsEnd, isUsable, type PartyGrant } from '../party-grants/party-grant.js';
import type { RefreshGrant } from '../party-grants/refresh-grant.js';
import type { Clock } from '../shared/clock.js';
import type { SignInClient } from '../vault/credential.js';

interface GoogleAccessDependencies {
  refreshGrant: RefreshGrant;
  clock: Clock;
}

export async function currentGoogleAccess(deps: GoogleAccessDependencies, { grant, client }: { grant: PartyGrant; client: SignInClient }) {
  if (grant.lost !== null) return { kind: 'refused' } as const;
  const now = deps.clock.now();
  const refreshed = isNearItsEnd(grant, now) && grant.refreshToken !== null
    ? await deps.refreshGrant({ client, grant }) : undefined;
  if (refreshed?.isOk === false) return { kind: refreshed.error.kind === 'unreachable' ? 'unavailable' : 'refused' } as const;
  const current = refreshed?.value ?? grant;
  if (current.signedInAt.getTime() !== grant.signedInAt.getTime() || !isUsable(current, deps.clock.now())) return { kind: 'refused' } as const;
  return { kind: 'authorized', accessToken: current.accessToken } as const;
}
