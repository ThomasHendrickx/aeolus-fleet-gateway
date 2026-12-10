import { beforeEach, describe, expect, it } from 'vitest';

import { FLEET_ID, memoryConnectionStore } from '../../../test/support/fleet-fakes.js';
import { aPersonDelivery, CHARLOTTE_GRANT, fakeCrewPersonShip, fakePersonShipDoor, holding, memoryOpenedDeliveries, memoryPersonCrews, memoryRoutes } from '../../../test/support/people-fakes.js';
import { PERSON_SHIP_ID } from '../../../test/support/sign-in-fakes.js';
import type { OpenedDelivery, PersonDelivery } from './ports.js';
import { createReadInbox } from './read-inbox.js';
import { ITEM_JOBS, routingDefaultsOf } from './routing.js';
import { createReadInboxState } from './read-inbox-state.js';
import { createReadWaitingCount } from './read-waiting-count.js';

// Every answer of a person's tools carries the state of their inbox beside
// it (gateway #256, design Q3): counts only, from one core call, so reading
// it confirms no delivery.

let crews: ReturnType<typeof memoryPersonCrews>;
let opened: ReturnType<typeof memoryOpenedDeliveries>;

beforeEach(() => {
  crews = memoryPersonCrews();
  opened = memoryOpenedDeliveries();
});

const OPENED: OpenedDelivery = {
  fleetId: FLEET_ID,
  shipId: PERSON_SHIP_ID,
  deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0009',
  messageId: 'msg_01m3tbfspe96yf1rnr4ank0009',
  senderShipId: 'shp_01m3tbfspe96yf1rnr4ank9trk',
  from: 'tracker',
  title: 'The build is red',
  contentType: 'text/plain',
  askedQuestionId: null,
  withdrawnQuestionId: null,
  stepId: null,
  withdrawnStepId: null,
  stepLink: null,
  openedIn: null,
  sentAt: new Date('2026-10-19T07:00:00.000Z'),
  openedAt: new Date('2026-10-19T07:30:00.000Z'),
};

function somePersonDeliveries(waiting: number): PersonDelivery[] {
  return Array.from({ length: waiting }, (_, index) => aPersonDelivery({ deliveryId: `dlv_01m3tbfspe96yf1rnr4ank000${String(index + 1)}` }));
}

function readInboxState(waiting: number | PersonDelivery[]) {
  const deliveries = typeof waiting === 'number' ? somePersonDeliveries(waiting) : waiting;
  const ship = fakePersonShipDoor({ crewToken: 'aeolus_ct_v1_charlotte', deliveries });
  const { door, held } = holding(ship.door);
  return { ...ship, door, held, readInboxState: createReadInboxState({ crewPersonShip: fakeCrewPersonShip(crews), crews, door, held, opened }) };
}

const MEETING_ADDED = aPersonDelivery({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0021', contentType: 'application/vnd.aeolus.meeting.added+json', payload: '{"meetingId":"mtg_01m5qa5j85mgd4z61d9c2k4mtg"}', headline: null, askedQuestionId: null });

describe("the state of a person's inbox, beside every answer of their tools", () => {
  it('counts how many deliveries wait and how many are opened and not dealt with', async () => {
    await opened.save(OPENED);

    await expect(readInboxState(2).readInboxState(CHARLOTTE_GRANT)).resolves.toEqual({ isOk: true, value: { waiting: 2, opened: 1 } });
  });

  it('counts none of either for an empty inbox', async () => {
    await expect(readInboxState(0).readInboxState(CHARLOTTE_GRANT)).resolves.toEqual({ isOk: true, value: { waiting: 0, opened: 0 } });
  });

  it('asks the fleet only how many wait while none does, taking no delivery', async () => {
    const { calls, readInboxState: read } = readInboxState(0);

    await read(CHARLOTTE_GRANT);

    expect(calls).toEqual(['inbox']);
  });

  it('counts no meeting notice, as aeolus_inbox lists none: not waiting and not opened', async () => {
    await opened.save({ ...OPENED, contentType: 'application/vnd.aeolus.meeting.mic+json' });

    await expect(readInboxState([...somePersonDeliveries(2), MEETING_ADDED]).readInboxState(CHARLOTTE_GRANT)).resolves.toEqual({ isOk: true, value: { waiting: 2, opened: 0 } });
  });

  it('gives the counts aeolus_inbox gives, as the notices are left out of both', async () => {
    await opened.save({ ...OPENED, contentType: 'application/vnd.aeolus.meeting.mic+json' });
    await opened.save({ ...OPENED, deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0010' });
    const { door, held, readInboxState: readState } = readInboxState([...somePersonDeliveries(2), MEETING_ADDED]);
    const readInbox = createReadInbox({ crewPersonShip: fakeCrewPersonShip(crews), crews, door, held, opened, routes: memoryRoutes([]), defaults: routingDefaultsOf(ITEM_JOBS.map((job) => ({ job, place: 'chat' as const }))), connections: memoryConnectionStore() });

    const [state, inbox] = await Promise.all([readState(CHARLOTTE_GRANT), readInbox(CHARLOTTE_GRANT)]);

    expect({ state: state.isOk && state.value, inbox: inbox.isOk && { waiting: inbox.value.waiting, opened: inbox.value.opened.length } }).toEqual({ state: { waiting: 2, opened: 1 }, inbox: { waiting: 2, opened: 1 } });
  });

  it('refuses a caller with no person ship', async () => {
    await expect(readInboxState(1).readInboxState({ fleetId: FLEET_ID, grantId: 'grant-2' })).resolves.toMatchObject({ isOk: false, error: { kind: 'NOT_A_PERSON' } });
  });
});

describe('the state of a person\'s inbox counts no question withdrawal: it settles the question it names (decision 0038)', () => {
  const QUESTION_ID = '0f8c2a4e-6b1d-4c3a-9e57-2d8b1f6a7c90';
  const WITHDRAWN = aPersonDelivery({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0030', askedQuestionId: QUESTION_ID });
  const WITHDRAWAL = aPersonDelivery({
    deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0031',
    contentType: 'application/vnd.aeolus.question-withdrawal+json',
    payload: `{"questionId":"${QUESTION_ID}"}`,
    headline: null,
    askedQuestionId: null,
    withdrawnQuestionId: QUESTION_ID,
  });

  it('counts neither a withdrawal nor the question it withdrew as waiting', async () => {
    await expect(readInboxState([WITHDRAWN, WITHDRAWAL]).readInboxState(CHARLOTTE_GRANT)).resolves.toEqual({ isOk: true, value: { waiting: 0, opened: 0 } });
  });

  it('counts no opened question its asker withdrew', async () => {
    await opened.save({ ...OPENED, contentType: 'application/vnd.aeolus.question+json', askedQuestionId: QUESTION_ID });

    await expect(readInboxState([WITHDRAWAL]).readInboxState(CHARLOTTE_GRANT)).resolves.toEqual({ isOk: true, value: { waiting: 0, opened: 0 } });
  });

  it("agrees with aeolus_inbox and the app's count on what waits: one open question", async () => {
    const alone = aPersonDelivery({ ...WITHDRAWAL, deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0032', withdrawnQuestionId: '7d1e9b3c-2a4f-4e8d-b6c1-5f0a9e3d2b71' });
    const { door, held, readInboxState: readState } = readInboxState([aPersonDelivery(), WITHDRAWN, WITHDRAWAL, alone]);
    const readInbox = createReadInbox({ crewPersonShip: fakeCrewPersonShip(crews), crews, door, held, opened, routes: memoryRoutes([]), defaults: routingDefaultsOf(ITEM_JOBS.map((job) => ({ job, place: 'chat' as const }))), connections: memoryConnectionStore() });
    const readWaitingCount = createReadWaitingCount({ crewPersonShip: fakeCrewPersonShip(crews), crews, door, held, opened });

    const [state, inbox, app] = await Promise.all([readState(CHARLOTTE_GRANT), readInbox(CHARLOTTE_GRANT), readWaitingCount(CHARLOTTE_GRANT)]);

    expect({ state: state.isOk && state.value.waiting, inbox: inbox.isOk && inbox.value.waiting, app: app.isOk && app.value.count }).toEqual({ state: 1, inbox: 1, app: 1 });
  });
});
