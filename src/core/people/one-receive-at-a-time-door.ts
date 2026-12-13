/**
 * One receive at a time for each crew (gateway #460, #461). Core takes a
 * crew's deliveries FOR UPDATE SKIP LOCKED, so while one receive of the crew
 * holds them, another receive of the same crew is handed none of them though
 * the inbox counts them. The gateway's wake, Slack and inbox reads each
 * receive for the same person ship; queued behind each other, each is handed
 * what waits, its own received ones again included. Within one gateway
 * instance only.
 */
import type { PersonShipDoor } from './ports.js';

export function createOneReceiveAtATimeDoor(door: PersonShipDoor): PersonShipDoor {
  /** The last receive of each crew, finished or not, which the next one waits on. */
  const lastReceive = new Map<string, Promise<unknown>>();
  return {
    ...door,
    pushReceive: (crewToken, take) => {
      const before = lastReceive.get(crewToken) ?? Promise.resolve();
      const receive = before.catch(() => undefined).then(() => door.pushReceive(crewToken, take));
      lastReceive.set(crewToken, receive);
      const forget = (): void => {
        if (lastReceive.get(crewToken) === receive) {
          lastReceive.delete(crewToken);
        }
      };
      receive.then(forget, forget);
      return receive;
    },
  };
}
