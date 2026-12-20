/** Resolve the current authority for a Calendar subscription without retaining the subscriber's crew token. */
import type { FleetId, ShipId } from '@aeolus-fleet/common';

import type { ConnectionStore, SendReachDoor } from '../connection/ports.js';
import type { OutsidePartySwitches } from '../outside-parties/ports.js';
import type { CallGrantOf } from '../party-grants/call-grant.js';
import type { PartyGrant } from '../party-grants/party-grant.js';
import type { PartyStore } from '../parties/ports.js';
import type { SignInClient } from '../vault/credential.js';

const GOOGLE_ISSUER = 'https://accounts.google.com';
const CALENDAR_RESOURCES = new Set([
  'https://calendarmcp.googleapis.com/mcp/v1',
  'https://calendarmcp.googleapis.com/mcp/v1self',
]);

interface GrantBinding {
  readonly personShipId: ShipId;
  readonly signedInAt: Date;
  readonly proxyShipId: ShipId;
}

interface Subscriber {
  readonly fleetId: FleetId;
  readonly party: string;
  readonly subscriberShipId: ShipId;
  readonly binding?: GrantBinding;
}

type CalendarAuthority =
  | { kind: 'authorized'; personShipId: ShipId; signedInAt: Date; proxyShipId: ShipId; proxyCrewToken: string; grant: PartyGrant; client: SignInClient }
  | { kind: 'refused' }
  | { kind: 'unavailable' };

export function createCalendarAuthority(deps: {
  connections: Pick<ConnectionStore, 'find'>;
  outsideParties: Pick<OutsidePartySwitches, 'isOn'>;
  parties: Pick<PartyStore, 'find'>;
  reach: SendReachDoor;
  callGrantOf: CallGrantOf;
  checkPolicy: (subscriber: Subscriber) => Promise<'holds' | 'lacks' | 'unread'>;
}) {
  return async ({ fleetId, party: name, subscriberShipId, binding }: Subscriber): Promise<CalendarAuthority> => {
    if (!(await deps.outsideParties.isOn(fleetId))) return { kind: 'refused' };
    const party = calendarParty(await deps.parties.find(fleetId, name));
    if (party === undefined) return { kind: 'refused' };
    if (party.crewToken === null) return { kind: 'unavailable' };
    const gateway = await deps.connections.find(fleetId);
    if (gateway === undefined) return { kind: 'unavailable' };
    const reached = await deps.reach.sendReach(gateway.crewToken, { senderShipId: subscriberShipId, recipientShipId: party.proxyShipId });
    if (!reached.isOk) return { kind: 'unavailable' };
    if (!reached.value.isReachable) return { kind: 'refused' };
    const policy = await deps.checkPolicy({ fleetId, party: name, subscriberShipId });
    if (policy === 'unread') return { kind: 'unavailable' };
    if (policy === 'lacks') return { kind: 'refused' };
    const found = await deps.callGrantOf({ fleetId, party: name, senderShipId: subscriberShipId });
    if (found.kind === 'unread') return { kind: 'unavailable' };
    if (found.kind !== 'grant') return { kind: 'refused' };
    const { personShipId, signedInAt } = found.grant;
    if (binding !== undefined && (binding.personShipId !== personShipId || binding.signedInAt.getTime() !== signedInAt.getTime() ||
        binding.proxyShipId !== party.proxyShipId)) return { kind: 'refused' };
    return {
      kind: 'authorized', personShipId, signedInAt, proxyShipId: party.proxyShipId, proxyCrewToken: party.crewToken,
      grant: found.grant, client: party.client,
    };
  };
}


// Cleanup may use only the sign-in that made the watch. It does not grant
// access to Calendar data or allow a send on behalf of the subscriber.
export function calendarParty(party: Awaited<ReturnType<PartyStore['find']>>) {
  if (party?.kind !== 'mcpServer' || party.credential.kind !== 'personSignIn' || party.proxyShipId === null ||
      !CALENDAR_RESOURCES.has(party.url) || party.credential.client.issuer !== GOOGLE_ISSUER ||
      !CALENDAR_RESOURCES.has(party.credential.client.resource)) return undefined;
  return { proxyShipId: party.proxyShipId, crewToken: party.crewToken, client: party.credential.client };
}
