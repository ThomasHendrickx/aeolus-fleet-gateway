import { memoryShipWakeups, scriptedShipWakeups } from '../../../test/support/ship-wakeups.js';
import type { DeliveryId } from '@aeolus-fleet/common';
import { beforeEach, describe, expect, it } from 'vitest';

import { FLEET_ID } from '../../../test/support/fleet-fakes.js';
import { aPushedDelivery, fakeProxyShipCrew } from '../../../test/support/mcp-out-fakes.js';
import { PROXY_SHIP_ID } from '../../../test/support/party-fakes.js';
import type { McpServerParty } from '../parties/party.js';
import { ok } from '../shared/result.js';
import type { HandCall, HandOutcome } from './hand-call.js';
import { createRunParty, type Sleep } from './run-party.js';

const CRM: McpServerParty = {
  fleetId: FLEET_ID,
  name: 'crm',
  kind: 'mcpServer', displayName: null,
  url: 'https://crm.example.com/mcp',
  credential: { kind: 'bearer', token: 'crm-token' },
  concurrencyLimit: 2,
  toolSwitches: null,
  state: 'crewed',
  proxyShipId: PROXY_SHIP_ID,
  secret: null,
  crewToken: 'aeolus_ct_v1_proxy',
  requestId: 'a-1',
  requestHash: 'h',
  approvedAt: new Date('2026-10-18T14:00:00.000Z'),
};

const ONE: DeliveryId = 'dlv_01m3tbfspe96yf1rnr4ank9d01';
const TWO: DeliveryId = 'dlv_01m3tbfspe96yf1rnr4ank9d02';
const THREE: DeliveryId = 'dlv_01m3tbfspe96yf1rnr4ank9d03';

let crew: ReturnType<typeof fakeProxyShipCrew>;
let stop: AbortController;
let handed: DeliveryId[];
let outcomes: Map<DeliveryId, HandOutcome[]>;
let held: Set<DeliveryId>;
let releases: (() => void)[];
let sleeps: number[];

/** The fleet's deliveries in flight come back from pushReceive until each is handled, as core's do. */
const handCall: HandCall = async ({ delivery }) => {
  handed.push(delivery.deliveryId);
  if (held.has(delivery.deliveryId)) {
    await new Promise<void>((release) => releases.push(release));
  }
  const outcome = outcomes.get(delivery.deliveryId)?.shift() ?? { kind: 'handled' };
  if (outcome.kind !== 'again') {
    crew.state.waiting = crew.state.waiting.filter((waiting) => waiting.deliveryId !== delivery.deliveryId);
  }
  return outcome;
};

/** Each sleep lets the calls run; the run stops once nothing waits in the fleet, or after enough rounds. */
const sleep: Sleep = async (ms) => {
  sleeps.push(ms);
  await new Promise((resolve) => setImmediate(resolve));
  if (crew.state.waiting.length === 0 || sleeps.length > 50) {
    stop.abort();
  }
};

beforeEach(() => {
  crew = fakeProxyShipCrew();
  stop = new AbortController();
  handed = [];
  outcomes = new Map();
  held = new Set();
  releases = [];
  sleeps = [];
});

function run(party: McpServerParty = CRM) {
  return createRunParty({ wakeups: scriptedShipWakeups(sleep, 2_000), crew, handCall, sleep, pollMs: 2_000, againWaitsMs: [1_000, 5_000, 30_000] })({ party, signal: stop.signal });
}

describe('the gateway takes the calls of a proxy ship, as its crew (interop 5.2)', () => {
  it('hands each delivery once, though the fleet hands it again while it is in flight', async () => {
    crew.state.waiting = [aPushedDelivery({ deliveryId: ONE }), aPushedDelivery({ deliveryId: TWO })];

    await expect(run()).resolves.toEqual({ ended: 'stopped' });
    expect(handed).toEqual([ONE, TWO]);
  });

  it('has no more calls in flight than the party takes at once', async () => {
    crew.state.waiting = [ONE, TWO, THREE].map((deliveryId) => aPushedDelivery({ deliveryId }));
    held = new Set([ONE, TWO]);
    const running = run();
    while (releases.length < 2) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(handed).toEqual([ONE, TWO]);
    releases.forEach((release) => {
      release();
    });
    await running;
    expect(handed).toEqual([ONE, TWO, THREE]);
  });

  it('asks the fleet for as many as the party takes at once', async () => {
    await run({ ...CRM, concurrencyLimit: 7 });

    expect(crew.received.at(0)).toBe(7);
  });

  it('hands a delivery answered again once its wait passed, each wait longer than the last', async () => {
    crew.state.waiting = [aPushedDelivery({ deliveryId: ONE })];
    outcomes.set(ONE, [{ kind: 'again' }, { kind: 'again' }, { kind: 'handled' }]);

    await run();

    expect({ handed, waits: sleeps.filter((ms) => ms !== 2_000) }).toEqual({ handed: [ONE, ONE, ONE], waits: [1_000, 5_000] });
  });

  it('hands a delivery answered again at once, though a look made while it was handed waits for a new delivery', async () => {
    // Its own stop: a sleep this run leaves behind never stops the next test's run.
    const ownStop = new AbortController();
    const waiting = [aPushedDelivery({ deliveryId: ONE })];
    let isHanding = false;
    const lookWaitsEnded: (() => void)[] = [];
    // As core's: a look skips the delivery a hand holds locked, finds nothing, and waits for a new delivery or its signal.
    const lockingCrew = {
      pushReceive: async (_crewToken: string, { max, signal }: { max: number; signal: AbortSignal }) => {
        if (isHanding) {
          await new Promise<void>((resolve) => {
            lookWaitsEnded.push(resolve);
            signal.addEventListener('abort', () => {
              resolve();
            });
          });
          return ok([]);
        }
        return ok(waiting.slice(0, max));
      },
    };
    const outcomesOfOne: HandOutcome[] = [{ kind: 'again' }, { kind: 'handled' }];
    const lockingHandCall: HandCall = async ({ delivery }) => {
      handed.push(delivery.deliveryId);
      isHanding = true;
      // The fleet's handed call holds the delivery while it runs.
      await new Promise((resolve) => setImmediate(resolve));
      isHanding = false;
      const outcome = outcomesOfOne.shift() ?? { kind: 'handled' };
      if (outcome.kind !== 'again') {
        waiting.length = 0;
      }
      return outcome;
    };
    const stopWhenNothingWaits: Sleep = async (ms) => {
      sleeps.push(ms);
      await new Promise((resolve) => setImmediate(resolve));
      if (waiting.length === 0) {
        ownStop.abort();
      }
    };
    const running = createRunParty({ wakeups: scriptedShipWakeups(stopWhenNothingWaits, 2_000), crew: lockingCrew, handCall: lockingHandCall, sleep: stopWhenNothingWaits, pollMs: 2_000, againWaitsMs: [1_000] })({ party: CRM, signal: ownStop.signal });
    for (let tick = 0; tick < 1_000 && handed.length < 2; tick += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const handedBeforeTheLookWaited = [...handed];
    ownStop.abort();
    lookWaitsEnded.forEach((end) => {
      end();
    });
    await running;

    expect(handedBeforeTheLookWaited).toEqual([ONE, ONE]);
  });

  it('polls again after a while when the fleet hands only what it already holds', async () => {
    crew.state.waiting = [aPushedDelivery({ deliveryId: ONE })];
    held = new Set([ONE]);
    const running = run();
    while (sleeps.length < 3) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    releases.forEach((release) => {
      release();
    });
    await running;

    expect(sleeps.slice(0, 3)).toEqual([2_000, 2_000, 2_000]);
  });

  it('ends when the fleet refuses the crew token: the proxy ship is not crewed by the gateway any more', async () => {
    crew.state.receiveRefusal = { code: 'UNAUTHORIZED', message: 'The crew token is not valid' };

    await expect(run()).resolves.toEqual({ ended: 'crewRefused' });
  });

  it('goes on after a wait while the fleet does not answer', async () => {
    crew.state.receiveRefusal = { code: 'UNAVAILABLE', message: 'The fleet did not answer' };
    crew.state.waiting = [aPushedDelivery({ deliveryId: ONE })];
    const running = run();
    while (sleeps.length < 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    crew.state.receiveRefusal = undefined;

    await expect(running).resolves.toEqual({ ended: 'stopped' });
    expect(handed).toEqual([ONE]);
  });

  it("waits longer each time while the fleet's company key is not reachable, and goes on once it is (decision 0068)", async () => {
    crew.state.receiveRefusal = { code: 'KEY_UNAVAILABLE', message: "The fleet's company key is not reachable: access denied" };
    crew.state.waiting = [aPushedDelivery({ deliveryId: ONE })];
    const running = run();
    while (sleeps.length < 4) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    crew.state.receiveRefusal = undefined;

    await expect(running).resolves.toEqual({ ended: 'stopped' });
    expect({ waits: sleeps.slice(0, 4), handed }).toEqual({ waits: [1_000, 5_000, 30_000, 30_000], handed: [ONE] });
  });

  it('takes up first what it resumes at its start, in flight as any delivery, and hands no delivery it resumed', async () => {
    const resumed: DeliveryId[] = [];
    crew.state.waiting = [aPushedDelivery({ deliveryId: ONE }), aPushedDelivery({ deliveryId: TWO })];
    const resuming = createRunParty({
      wakeups: scriptedShipWakeups(sleep, 2_000),
      crew,
      handCall,
      resume: () =>
        Promise.resolve([
          {
            deliveryId: ONE,
            hand: () => {
              resumed.push(ONE);
              crew.state.waiting = crew.state.waiting.filter((waiting) => waiting.deliveryId !== ONE);
              return Promise.resolve({ kind: 'handled' as const });
            },
          },
        ]),
      sleep,
      pollMs: 2_000,
      againWaitsMs: [1_000],
    });

    await resuming({ party: CRM, signal: stop.signal });

    expect({ resumed, handed }).toEqual({ resumed: [ONE], handed: [TWO] });
  });
});


it('takes calls only on the party lease wake and stops its stream at shutdown', async () => {
  const streams = memoryShipWakeups();
  const ownStop = new AbortController();
  const running = createRunParty({ wakeups: streams.open, crew, handCall, sleep, pollMs: 2000, againWaitsMs: [1000] })({ party: CRM, signal: ownStop.signal });
  await new Promise((resolve) => setImmediate(resolve));
  expect(streams.leases.map(({ token }) => token)).toEqual([CRM.crewToken]);
  expect(crew.received).toEqual([]);
  streams.wake();
  await new Promise((resolve) => setImmediate(resolve));
  expect(crew.received).toEqual([2]);
  streams.wake();
  await new Promise((resolve) => setImmediate(resolve));
  expect(crew.received).toEqual([2, 2]);
  ownStop.abort();
  expect(await running).toEqual({ ended: 'stopped' });
  expect(await streams.leases[0]?.hints.wait()).toBe(false);
});

it('stops taking calls when the stream reports the lease ended', async () => {
  const streams = memoryShipWakeups();
  const running = createRunParty({ wakeups: streams.open, crew, handCall, sleep, pollMs: 2000, againWaitsMs: [1000] })({ party: CRM, signal: stop.signal });
  await new Promise((resolve) => setImmediate(resolve));
  streams.leases[0]?.end();
  expect(await running).toEqual({ ended: 'crewRefused' });
  expect(crew.received).toEqual([]);
});

it('resumes saved reports after restart within the free slots and excludes active deliveries', async () => {
  const streams = memoryShipWakeups();
  const recovered: DeliveryId[] = [];
  const queries: { limit: number; excluding: readonly DeliveryId[] }[] = [];
  let releaseFirst: () => void = () => undefined;
  const first = new Promise<void>((resolve) => { releaseFirst = resolve; });

  const running = createRunParty({
    wakeups: streams.open,
    crew,
    handCall,
    sleep,
    pollMs: 2000,
    againWaitsMs: [1000],
    resumeReports: (_party, space) => {
      queries.push(space);
      if (queries.length === 1) {
        return Promise.resolve([{ deliveryId: ONE, hand: async () => {
          await first;
          recovered.push(ONE);
          return { kind: 'handled' as const };
        } }, { deliveryId: TWO, hand: () => {
          recovered.push(TWO);
          return Promise.resolve({ kind: 'handled' as const });
        } }]);
      }
      return Promise.resolve([{ deliveryId: THREE, hand: () => {
        recovered.push(THREE);
        stop.abort();
        releaseFirst();
        return Promise.resolve({ kind: 'handled' as const });
      } }]);
    },
  })({ party: CRM, signal: stop.signal });

  streams.wake();
  await expect(running).resolves.toEqual({ ended: 'stopped' });
  expect(queries).toEqual([{ limit: 2, excluding: [] }, { limit: 1, excluding: [ONE] }]);
  expect(recovered).toEqual([TWO, THREE, ONE]);
  expect(handed).toEqual([]);
});

it('takes a fresh delivery while saved reports still wait for the only slot', async () => {
  const saved = new Set([ONE, TWO]);
  let reportsWaitingAtHand: DeliveryId[] = [];
  crew.state.waiting = [aPushedDelivery({ deliveryId: THREE })];
  const runParty = createRunParty({
    wakeups: scriptedShipWakeups(sleep, 2_000),
    crew,
    handCall: (input) => {
      reportsWaitingAtHand = [...saved];
      return handCall(input);
    },
    sleep,
    pollMs: 2_000,
    againWaitsMs: [1_000],
    resumeReports: (_party, { limit, excluding }) => Promise.resolve(
      [...saved].filter((id) => !excluding.includes(id)).slice(0, limit).map((deliveryId) => ({
        deliveryId,
        hand: () => {
          saved.delete(deliveryId);
          return Promise.resolve({ kind: 'handled' });
        },
      })),
    ),
  });

  await expect(runParty({ party: { ...CRM, concurrencyLimit: 1 }, signal: stop.signal })).resolves.toEqual({ ended: 'stopped' });
  expect(handed).toEqual([THREE]);
  expect(reportsWaitingAtHand).toEqual([TWO]);
  expect(saved.size).toBe(0);
});

it('keeps looking for deliveries without querying an empty report store again', async () => {
  const streams = memoryShipWakeups();
  let reads = 0;
  const runParty = createRunParty({
    wakeups: streams.open,
    crew,
    handCall,
    sleep,
    pollMs: 2_000,
    againWaitsMs: [1_000],
    resumeReports: () => {
      reads += 1;
      return Promise.resolve([]);
    },
  });

  const running = runParty({ party: CRM, signal: stop.signal });
  await new Promise((resolve) => setImmediate(resolve));
  const startupLooks = crew.received.length;
  for (let look = 0; look < 3; look += 1) {
    streams.wake();
    await new Promise((resolve) => setImmediate(resolve));
  }
  stop.abort();
  await running;

  expect(crew.received).toHaveLength(startupLooks + 3);
  expect(reads).toBe(1);
});

it('recovers a report saved after startup when the fleet no longer offers the delivery', async () => {
  let isReportPending = false;
  crew.state.waiting = [aPushedDelivery({ deliveryId: ONE })];
  const streams = memoryShipWakeups();
  const runParty = createRunParty({
    wakeups: streams.open,
    crew,
    handCall: () => {
      // The reply was sent and the fleet acknowledged the delivery before the report failed.
      crew.state.waiting = [];
      isReportPending = true;
      return Promise.resolve({ kind: 'again' });
    },
    sleep: () => Promise.resolve(),
    pollMs: 2_000,
    againWaitsMs: [1_000],
    resumeReports: (_party, { excluding }) => Promise.resolve(
      isReportPending && !excluding.includes(ONE) ? [{
        deliveryId: ONE,
        hand: () => {
          isReportPending = false;
          return Promise.resolve({ kind: 'handled' });
        },
      }] : [],
    ),
  });

  const running = runParty({ party: CRM, signal: stop.signal });
  streams.wake();
  await new Promise((resolve) => setImmediate(resolve));
  stop.abort();
  await running;

  expect(isReportPending).toBe(false);
});
