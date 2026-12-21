import type { DeliveryId } from '@aeolus-fleet/common';
import type { CallStore, ProxyShipCrew } from './hand-call.js';
import type { McpServerParty } from '../parties/party.js';
import { createReportCall } from './report-call.js';

/** Resume reports kept after their replies reached the fleet. */
export function createResumeReports(deps: { crew: ProxyShipCrew; calls: CallStore }) {
  const report = createReportCall(deps);
  return async (party: McpServerParty, space: { limit: number; excluding: readonly DeliveryId[] }) => {
    const crewToken = party.crewToken;
    if (crewToken === null) {
      return [];
    }
    const sent = await deps.calls.sent({ fleetId: party.fleetId, party: party.name, ...space });
    return sent.map((call) => ({ deliveryId: call.deliveryId, hand: () => report(crewToken, call) }));
  };
}
