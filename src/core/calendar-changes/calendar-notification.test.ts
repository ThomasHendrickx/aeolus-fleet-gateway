import { expect, it } from 'vitest';

import { FLEET_ID } from '../../../test/support/fleet-fakes.js';
import { createCalendarNotification } from './calendar-notification.js';

const at = new Date('2026-12-20T12:00:00Z');
const binding = { id: 'stored-channel', fleetId: FLEET_ID, subscriptionId: 'subscription', verificationHash: 'expected',
  resourceId: 'resource', providerCalendarId: 'calendar@example.test', expiresAt: new Date('2026-12-20T13:00:00Z') };

it('rejects unmatched notifications without reading changes', async () => {
  const handled: string[] = [];
  const notify = createCalendarNotification({
    clock: { now: () => at },
    channels: { find: ({ id }) => Promise.resolve(id === binding.id ? binding : undefined) },
    verifies: (received, expected) => received === expected,
    reconcile: ({ id }) => { handled.push(id); return Promise.resolve('accepted'); },
  });
  const notification = { fleetId: FLEET_ID, channelId: binding.id, verification: binding.verificationHash, resourceId: 'another-resource' };

  await expect(notify(notification)).resolves.toBe('unknown');
  await expect(notify({ ...notification, channelId: 'another-channel' })).resolves.toBe('unknown');
  expect(handled).toEqual([]);
});

it('answers only after reconciliation returns the fleet send result', async () => {
  const notify = createCalendarNotification({
    clock: { now: () => at },
    channels: { find: () => Promise.resolve(binding) },
    verifies: (received, expected) => received === expected,
    reconcile: () => Promise.resolve('unavailable'),
  });

  await expect(notify({
    fleetId: FLEET_ID, channelId: binding.id, verification: binding.verificationHash, resourceId: binding.resourceId,
  })).resolves.toBe('unavailable');
});

it('waits for the provider resource on a verified early watch callback', async () => {
  const notify = createCalendarNotification({
    clock: { now: () => at },
    channels: { find: () => Promise.resolve({ ...binding, resourceId: null }) },
    verifies: (received, expected) => received === expected,
    reconcile: () => Promise.reject(new Error('Cannot process an unbound channel')),
  });

  await expect(notify({
    fleetId: FLEET_ID, channelId: binding.id, verification: binding.verificationHash, resourceId: binding.resourceId,
  })).resolves.toBe('unavailable');
});
