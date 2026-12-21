import type { DeliveryId } from '@aeolus-fleet/common';

import type { ShipWakeups } from '../connection/ship-wakeups.js';

import type { McpServerParty } from '../parties/party.js';
import type { HandOutcome, ProxyShipCrew, PushedDelivery } from './hand-call.js';

/** Outbound port: waits the given time, or less once the signal aborts. */
export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

/** The fleet's codes for a crew token it no longer takes: the gateway does not crew the proxy ship any more. */
const CREW_REFUSED = new Set(['UNAUTHORIZED', 'LEASE_ENDED']);

/** The fleet's code for a sealed fleet whose company key core cannot reach (decision 0068): nothing was claimed, the delivery waits. */
const KEY_UNAVAILABLE = 'KEY_UNAVAILABLE';

/** A party whose proxy ship's deliveries the gateway takes: its crew token, and the most it takes at once. */
interface TakingParty {
  readonly crewToken: string | null;
  readonly concurrencyLimit: number;
}

export type RunPartyOf<P extends TakingParty> = (input: { party: P; signal: AbortSignal }) => Promise<{ ended: 'stopped' | 'crewRefused' }>;

export type RunParty = RunPartyOf<McpServerParty>;

/**
 * Use case: the gateway takes the calls of a party's proxy ship, as its
 * crew, on lease stream wakes and safety looks until stopped (interop 5.2).
 * Each delivery pushReceive takes
 * is handed to the server once while in flight, with no more calls at once
 * than the party takes. A delivery answered again waits, longer each time,
 * before it is handed with the next number, a look still waiting then cut
 * short so it is taken again at once; the fleet counts each an
 * attempt and stops at the fifth. While the fleet answers only what the
 * gateway already holds, or does not answer, it looks again after a while.
 * Local hand completions request another look. Saved reports are checked
 * at startup and after a hand backs off. A full batch keeps recovery
 * pending, and if reports take every slot, the fleet gets the next look.
 * While core cannot reach the fleet's company key
 * (KEY_UNAVAILABLE), nothing was claimed: it waits longer each time and goes
 * on once the key is back, never taking the proxy ship's crew as ended.
 */
export function createRunParty<P extends TakingParty = McpServerParty>(deps: {
  crew: Pick<ProxyShipCrew, 'pushReceive'>;
  wakeups: ShipWakeups;
  handCall: (input: { party: P; delivery: PushedDelivery; signal: AbortSignal }) => Promise<HandOutcome>;
  /** What the party took up before it stopped and takes up first now, by delivery, as an outside agent's task it followed. */
  resume?: (input: { party: P; signal: AbortSignal }) => Promise<{ deliveryId: DeliveryId; hand: () => Promise<HandOutcome> }[]>;
  resumeReports?: (party: P, space: { limit: number; excluding: readonly DeliveryId[] }) => Promise<{ deliveryId: DeliveryId; hand: () => Promise<HandOutcome> }[]>;
  sleep: Sleep;
  pollMs: number;
  againWaitsMs: readonly number[];
}): RunPartyOf<P> {
  return async ({ party, signal }) => {
    const crewToken = party.crewToken;
    if (crewToken === null) {
      return { ended: 'crewRefused' };
    }
    const stopping = new AbortController();
    const runSignal = AbortSignal.any([signal, stopping.signal]);
    const looks = deps.wakeups(crewToken, runSignal);
    const max = party.concurrencyLimit;
    const inFlight = new Map<DeliveryId, Promise<void>>();
    const agains = new Map<DeliveryId, number>();
    const resumeReports = deps.resumeReports;
    let shouldReadReports = resumeReports !== undefined;
    let shouldLookForDeliveriesFirst = false;
    let keyUnavailableInARow = 0;

    const hand = async (deliveryId: DeliveryId, handOnce: () => Promise<HandOutcome>): Promise<void> => {
      let outcome: HandOutcome;
      try {
          outcome = await handOnce();
        } catch {
          // A failure of the gateway's own (its database): nothing was decided, so the delivery comes again.
          outcome = { kind: 'again' };
        }
        if (outcome.kind === 'again') {
          const count = (agains.get(deliveryId) ?? 0) + 1;
          agains.set(deliveryId, count);
          await deps.sleep(deps.againWaitsMs[Math.min(count, deps.againWaitsMs.length) - 1] ?? deps.pollMs, signal);
          // A reply may be saved as sent even when the fleet no longer offers the delivery.
          shouldReadReports ||= resumeReports !== undefined;
        } else {
          agains.delete(deliveryId);
        }
      };
      const startOne = (deliveryId: DeliveryId, handOnce: () => Promise<HandOutcome>) => {
        inFlight.set(
          deliveryId,
          hand(deliveryId, handOnce).finally(() => { inFlight.delete(deliveryId); looks.request(); }),
        );
      };
      const start = (delivery: PushedDelivery) => {
        startOne(delivery.deliveryId, () => deps.handCall({ party, delivery, signal }));
      };

      try {
      for (const resumed of (await deps.resume?.({ party, signal })) ?? []) {
        startOne(resumed.deliveryId, resumed.hand);
      }
      if (shouldReadReports) { looks.request(); }

      while (!signal.aborted) {
        if (!(await looks.wait())) { break; }
        if (inFlight.size >= max) {
          await Promise.race(inFlight.values());
          looks.request();
          continue;
        }
        if (resumeReports && shouldReadReports && !shouldLookForDeliveriesFirst) {
          const limit = max - inFlight.size;
          shouldReadReports = false;
          const reports = await resumeReports(party, { limit, excluding: [...inFlight.keys()] });
          // Keep requests made by hands that finished while the store was being read.
          shouldReadReports ||= reports.length === limit;
          for (const { deliveryId, hand: resumeReport } of reports) {
            startOne(deliveryId, resumeReport);
          }
          if (inFlight.size >= max) {
            shouldLookForDeliveriesFirst = true;
            await Promise.race(inFlight.values());
            looks.request();
            continue;
          }
        }
        shouldLookForDeliveriesFirst = false;
        // A look that ran while a delivery in flight was locked by its hand skipped it and waits for a new one, so
        // it ends once one in flight ends: a delivery answered again is taken again at once. A look cut this way
        // loses nothing: what it took is in flight with the crew and comes back first.
        const looking = new AbortController();
        if (inFlight.size > 0) {
          void Promise.race(inFlight.values()).then(() => {
            looking.abort();
          });
        }
        const received = await deps.crew.pushReceive(crewToken, { max, signal: AbortSignal.any([runSignal, looking.signal]) });
        if (!received.isOk && CREW_REFUSED.has(received.error.code)) {
          await Promise.all(inFlight.values());
          return { ended: 'crewRefused' };
        }
        if (!received.isOk && looking.signal.aborted) {
          looks.request();
          continue;
        }
        keyUnavailableInARow = !received.isOk && received.error.code === KEY_UNAVAILABLE ? keyUnavailableInARow + 1 : 0;
        const fresh = received.isOk ? received.value.filter((delivery) => !inFlight.has(delivery.deliveryId)).slice(0, max - inFlight.size) : [];
        fresh.forEach(start);
        if (!received.isOk) {
          const waitMs = keyUnavailableInARow === 0 ? deps.pollMs : (deps.againWaitsMs[Math.min(keyUnavailableInARow, deps.againWaitsMs.length) - 1] ?? deps.pollMs);
          await deps.sleep(waitMs, runSignal);
        }
        if (shouldReadReports || !received.isOk) {
          looks.request();
        }

      }
      await Promise.all(inFlight.values());
      return { ended: looks.isEnded() ? 'crewRefused' : 'stopped' };
    } finally {
      stopping.abort();
      looks.close();
    }
  };
}
