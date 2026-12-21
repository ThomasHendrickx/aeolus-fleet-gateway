import { isNearItsEnd, isUsable, type PartyGrant } from '../party-grants/party-grant.js';
import type { PartyGrants } from '../party-grants/ports.js';
import type { RefreshGrant } from '../party-grants/refresh-grant.js';
import type { PartyStore } from '../parties/ports.js';
import type { Clock } from '../shared/clock.js';
import type { SignInClient } from '../vault/credential.js';
import { calendarParty, type createCalendarAuthority } from './calendar-authority.js';
import type { createCalendarService } from './calendar-service.js';
import type { CalendarSubscription } from './subscriptions.js';

interface CalendarAccessDependencies {
  refreshGrant: RefreshGrant;
  clock: Clock;
}

async function currentAccess(deps: CalendarAccessDependencies, { grant, client }: { grant: PartyGrant; client: SignInClient }) {
  if (grant.lost !== null) return { kind: 'refused' } as const;
  const now = deps.clock.now();
  const refreshed = isNearItsEnd(grant, now) && grant.refreshToken !== null
    ? await deps.refreshGrant({ client, grant }) : undefined;
  if (refreshed?.isOk === false) return { kind: refreshed.error.kind === 'unreachable' ? 'unavailable' : 'refused' } as const;
  const current = refreshed?.value ?? grant;
  if (current.signedInAt.getTime() !== grant.signedInAt.getTime() || !isUsable(current, deps.clock.now())) return { kind: 'refused' } as const;
  return { kind: 'authorized', accessToken: current.accessToken } as const;
}

export function createCalendarAccess(deps: CalendarAccessDependencies & {
  authorityOf: ReturnType<typeof createCalendarAuthority>;
}): Parameters<typeof createCalendarService>[0]['authorize'] {
  return async (subscription) => {
    const authority = await deps.authorityOf(subscription);
    if (authority.kind !== 'authorized') return authority;
    const access = await currentAccess(deps, authority);
    if (access.kind !== 'authorized') return access;
    return {
      ...access,
      binding: { personShipId: authority.personShipId, proxyShipId: authority.proxyShipId, signedInAt: authority.signedInAt },
    };
  };
}

export function createCalendarCleanupAccess(deps: CalendarAccessDependencies & {
  parties: Pick<PartyStore, 'find'>;
  grants: Pick<PartyGrants, 'ofPerson'>;
}): Parameters<typeof createCalendarService>[0]['authorizeCleanup'] {
  return async ({ fleetId, party: name, binding }: CalendarSubscription) => {
    const party = calendarParty(await deps.parties.find(fleetId, name));
    if (party?.proxyShipId !== binding.proxyShipId) return { kind: 'refused' };
    const grant = await deps.grants.ofPerson(fleetId, { party: name, personShipId: binding.personShipId });
    if (grant?.signedInAt.getTime() !== binding.signedInAt.getTime()) return { kind: 'refused' };
    return currentAccess(deps, { grant, client: party.client });
  };
}
