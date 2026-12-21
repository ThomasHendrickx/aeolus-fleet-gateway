import type { PartyGrants } from '../party-grants/ports.js';
import type { PartyStore } from '../parties/ports.js';
import { calendarParty, type createCalendarAuthority } from './calendar-authority.js';
import type { createCalendarService } from './calendar-service.js';
import type { CalendarSubscription } from './subscriptions.js';

import { currentGoogleAccess } from '../outside-changes/google-access.js';

export function createCalendarAccess(deps: Parameters<typeof currentGoogleAccess>[0] & {
  authorityOf: ReturnType<typeof createCalendarAuthority>;
}): Parameters<typeof createCalendarService>[0]['authorize'] {
  return async (subscription) => {
    const authority = await deps.authorityOf(subscription);
    if (authority.kind !== 'authorized') return authority;
    const access = await currentGoogleAccess(deps, authority);
    if (access.kind !== 'authorized') return access;
    return {
      ...access,
      binding: { personShipId: authority.personShipId, proxyShipId: authority.proxyShipId, signedInAt: authority.signedInAt },
    };
  };
}

export function createCalendarCleanupAccess(deps: Parameters<typeof currentGoogleAccess>[0] & {
  parties: Pick<PartyStore, 'find'>;
  grants: Pick<PartyGrants, 'ofPerson'>;
}): Parameters<typeof createCalendarService>[0]['authorizeCleanup'] {
  return async ({ fleetId, party: name, binding }: CalendarSubscription) => {
    const party = calendarParty(await deps.parties.find(fleetId, name));
    if (party?.proxyShipId !== binding.proxyShipId) return { kind: 'refused' };
    const grant = await deps.grants.ofPerson(fleetId, { party: name, personShipId: binding.personShipId });
    if (grant?.signedInAt.getTime() !== binding.signedInAt.getTime()) return { kind: 'refused' };
    return currentGoogleAccess(deps, { grant, client: party.client });
  };
}
