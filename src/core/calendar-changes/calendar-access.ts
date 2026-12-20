import { isNearItsEnd, isUsable } from '../party-grants/party-grant.js';
import type { RefreshGrant } from '../party-grants/refresh-grant.js';
import type { Clock } from '../shared/clock.js';
import type { createCalendarAuthority } from './calendar-authority.js';
import type { createCalendarService } from './calendar-service.js';

export function createCalendarAccess(deps: {
  authorityOf: ReturnType<typeof createCalendarAuthority>;
  refreshGrant: RefreshGrant;
  clock: Clock;
}): Parameters<typeof createCalendarService>[0]['authorize'] {
  return async (subscription) => {
    const authority = await deps.authorityOf(subscription);
    if (authority.kind !== 'authorized') return authority;
    const { client, grant } = authority;
    const now = deps.clock.now();
    const refreshed = isNearItsEnd(grant, now) && grant.refreshToken !== null
      ? await deps.refreshGrant({ client, grant }) : undefined;
    if (refreshed?.isOk === false) return { kind: refreshed.error.kind === 'unreachable' ? 'unavailable' : 'refused' };
    const current = refreshed?.value ?? grant;
    if (current.signedInAt.getTime() !== grant.signedInAt.getTime() || !isUsable(current, now)) return { kind: 'refused' };
    return {
      kind: 'authorized', accessToken: current.accessToken,
      binding: { personShipId: authority.personShipId, proxyShipId: authority.proxyShipId, signedInAt: authority.signedInAt },
    };
  };
}
