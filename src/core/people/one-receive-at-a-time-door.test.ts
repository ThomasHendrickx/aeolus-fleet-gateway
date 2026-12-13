import { describe, expect, it } from 'vitest';

import { aPersonDelivery, fakePersonShipDoor } from '../../../test/support/people-fakes.js';
import { ok } from '../shared/result.js';
import { createOneReceiveAtATimeDoor } from './one-receive-at-a-time-door.js';
import type { PersonShipDoor, PushedPersonDelivery } from './ports.js';

// Core takes a crew's deliveries FOR UPDATE SKIP LOCKED: while one receive of
// the crew holds them, another receive of the same crew is handed none of
// them though the inbox counts them (gateway #460, #461). A wake and a read
// of the person's inbox receive for the same crew at once.

const CREW = 'person-crew';
const OTHER_CREW = 'other-person-crew';
const WITHDRAWAL = aPersonDelivery({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0031', contentType: 'application/vnd.aeolus.question-withdrawal+json' });

/** A fleet that skips what a receive still in flight holds, as core's SKIP LOCKED does, until that receive is let finish. */
function aFleetThatSkipsLocked() {
  const { door } = fakePersonShipDoor({ crewToken: CREW, deliveries: [WITHDRAWAL] });
  const locked = new Set<string>();
  const finishing: (() => void)[] = [];
  const skipping: PersonShipDoor = {
    ...door,
    pushReceive: async (crewToken, take) => {
      const taken = await door.pushReceive(crewToken, take);
      if (!taken.isOk) {
        return taken;
      }
      const free = taken.value.filter(({ deliveryId }) => !locked.has(deliveryId));
      for (const { deliveryId } of free) {
        locked.add(deliveryId);
      }
      await new Promise<void>((resolve) => finishing.push(resolve));
      for (const { deliveryId } of free) {
        locked.delete(deliveryId);
      }
      return ok(free);
    },
  };
  const finishAll = async (): Promise<void> => {
    while (finishing.length > 0) {
      finishing.shift()?.();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { door: skipping, finishAll };
}

const idsOf = (taken: Awaited<ReturnType<PersonShipDoor['pushReceive']>>): string[] => (taken.isOk ? taken.value.map(({ deliveryId }: PushedPersonDelivery) => deliveryId) : []);

describe('one receive at a time for each crew', () => {
  it('hands a second receive of the same crew what the first one held, once it finished', async () => {
    const fleet = aFleetThatSkipsLocked();
    const door = createOneReceiveAtATimeDoor(fleet.door);

    const wake = door.pushReceive(CREW, { max: 10, shouldSkipHanded: true });
    const read = door.pushReceive(CREW, { max: 10 });
    await new Promise((resolve) => setImmediate(resolve));
    await fleet.finishAll();

    expect({ wake: idsOf(await wake), read: idsOf(await read) }).toEqual({ wake: [WITHDRAWAL.deliveryId], read: [WITHDRAWAL.deliveryId] });
  });

  it('lets a receive of another crew go on while one of this crew is in flight', async () => {
    const fleet = aFleetThatSkipsLocked();
    const door = createOneReceiveAtATimeDoor(fleet.door);

    const held = door.pushReceive(CREW, { max: 10 });
    // The fake fleet refuses the other crew at once: it answers without waiting on the first.
    const other = await door.pushReceive(OTHER_CREW, { max: 10 }).then(() => 'answered');
    await fleet.finishAll();
    await held;

    expect(other).toBe('answered');
  });

  it('goes on to the next receive after one the fleet refused', async () => {
    const fleet = aFleetThatSkipsLocked();
    const door = createOneReceiveAtATimeDoor({ ...fleet.door, pushReceive: (crewToken, take) => (take.max === 1 ? Promise.reject(new Error('The fleet did not answer')) : fleet.door.pushReceive(crewToken, take)) });

    const failed = door.pushReceive(CREW, { max: 1 }).catch(() => 'failed');
    const read = door.pushReceive(CREW, { max: 10 });
    await new Promise((resolve) => setImmediate(resolve));
    await fleet.finishAll();

    expect({ failed: await failed, read: idsOf(await read) }).toEqual({ failed: 'failed', read: [WITHDRAWAL.deliveryId] });
  });
});
