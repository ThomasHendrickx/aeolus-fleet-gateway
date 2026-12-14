import type { MediaId, MessageId } from '@aeolus-fleet/common';

import { refuse, type DomainError } from '../shared/errors.js';
import { err, ok, type Result } from '../shared/result.js';
import type { CrewPersonShip } from './crew-person-ship.js';
import { asPersonCrew, withOwnRefusal, type PersonCaller, type PersonCrewError } from './person-crew.js';
import type { PersonCrews, PersonSelector, PersonShipDoor } from './ports.js';

/** The fleet's code for a call it gave no answer to: the message may be stored, so the same key sends it once. */
const NO_ANSWER = 'UNAVAILABLE';

/** Outbound port: a new key for a message the person gave none. */
export interface SendKeys {
  newIdempotencyKey(): string;
}

export type SendMessage = (input: {
  caller: PersonCaller;
  to: PersonSelector;
  callId?: MessageId;
  contentType: string;
  payload: string;
  media?: readonly MediaId[] | undefined;
  idempotencyKey?: string;
}) => Promise<Result<{ messageId: MessageId }, PersonCrewError | (DomainError<'SEND_REFUSED'> & { fleetCode?: string })>>;

/**
 * Use case: a person starts a message as their person ship (aeolus-fleet
 * #1046), to a ship by its name or any ship of a type. The fleet checks the
 * ship's scopes and the network rules at send time, so the gateway adds no
 * rule of its own and passes the fleet's reason on when it refuses. The
 * person's own key, when given, makes a send tried again go once. A send
 * the fleet gave no answer to is said as such, not as a refusal: it may be
 * stored, and sending again under the same key stores it once.
 */
export function createSendMessage(deps: { crewPersonShip: CrewPersonShip; crews: PersonCrews; door: PersonShipDoor; keys: SendKeys }): SendMessage {
  return async ({ caller, to, callId, contentType, payload, media, idempotencyKey }) => {
    const message = { to, ...(callId === undefined ? {} : { callId }), contentType, payload, ...(media === undefined ? {} : { media }), idempotencyKey: idempotencyKey ?? deps.keys.newIdempotencyKey() };
    const sent = await asPersonCrew(deps, { caller, run: (crew) => withOwnRefusal(deps.door.send(crew.crewToken, message)) });
    if (!sent.isOk) {
      return sent;
    }
    const taken = sent.value.value;
    if (taken.isOk) {
      return ok(taken.value);
    }
    if (taken.error.code === NO_ANSWER) {
      return refuse('FLEET_UNAVAILABLE', taken.error.message);
    }
    return err({
      kind: 'SEND_REFUSED',
      message: `The fleet did not take your message: ${taken.error.message}`,
      ...(media === undefined ? {} : { fleetCode: taken.error.code }),
    });
  };
}
