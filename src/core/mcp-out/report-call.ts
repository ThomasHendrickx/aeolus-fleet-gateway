import type { Call, CallStore, HandOutcome, ProxyShipCrew } from './hand-call.js';

/** Report a delivery whose reply already reached the fleet. */
export function createReportCall(deps: { crew: ProxyShipCrew; calls: CallStore }) {
  return async (crewToken: string, call: Call): Promise<HandOutcome> => {
    const ack = await deps.crew.ack(crewToken, call.deliveryId);
    const report = ack.isOk ? await deps.crew.handled(crewToken, call.deliveryId) : ack;
    if (!report.isOk && report.error.code !== 'DELIVERY_NOT_FOUND') {
      return { kind: 'again' };
    }
    await deps.calls.save({ ...call, state: 'done' });
    return report.isOk ? { kind: 'handled' } : { kind: 'undeliverable' };
  };
}
