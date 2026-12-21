import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { createDeliverOutsideChanges } from './deliver-outside-changes.js';

it('discards an outstanding reference when current provider eligibility is lost', async () => {
  const subscription = { fleetId: FLEET_ID, id: 'subscription', subscriberShipId: SHIP_ID, refusal: null };
  const pending = new Map([['stable-key', { idempotencyKey: 'stable-key', fileId: 'target-file' }]]);
  const deliver = createDeliverOutsideChanges({
    find: () => Promise.resolve(subscription),
    pending: () => Promise.resolve([...pending.values()]),
    accept: (_id, key) => { pending.delete(key); return Promise.resolve(); },
    refuse: () => Promise.reject(new Error('Unexpected subscription refusal')),
    authorize: () => Promise.resolve({ kind: 'authorized', proxyCrewToken: 'fixture' }),
    prepare: () => Promise.resolve({ kind: 'withheld' }),
    sender: { send: () => Promise.reject(new Error('Unexpected send')) },
  });
  await expect(deliver(subscription)).resolves.toBe('accepted');
  expect(pending.size).toBe(0);
});
