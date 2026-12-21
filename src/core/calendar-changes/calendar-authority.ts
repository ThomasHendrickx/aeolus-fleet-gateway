import type { PartyStore } from '../parties/ports.js';
import { createGoogleSubscriptionAuthority, googleSubscriptionParty, type GoogleSubscriber } from '../outside-changes/google-subscription-authority.js';

const CALENDAR_RESOURCES = new Set([
  'https://calendarmcp.googleapis.com/mcp/v1',
  'https://calendarmcp.googleapis.com/mcp/v1self',
]);

export function createCalendarAuthority(deps: Omit<Parameters<typeof createGoogleSubscriptionAuthority>[0], 'resources'>) {
  const authorize = createGoogleSubscriptionAuthority({ ...deps, resources: CALENDAR_RESOURCES });
  return async (subscriber: GoogleSubscriber) => {
    const answer = await authorize(subscriber);
    if (answer.kind !== 'authorized') return answer;
    const { personShipId, proxyShipId, proxyCrewToken, signedInAt, grant, client } = answer;
    return { kind: 'authorized' as const, personShipId, proxyShipId, proxyCrewToken, signedInAt, grant, client };
  };
}

export function calendarParty(party: Awaited<ReturnType<PartyStore['find']>>) {
  return googleSubscriptionParty(party, CALENDAR_RESOURCES);
}
