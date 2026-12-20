import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { MATHILDE_SHIP_ID } from '../../../test/support/party-grant-fakes.js';
import { createCalendarService } from './calendar-service.js';
import type { CalendarChannel } from './calendar-channels.js';
import type { CalendarSubscription } from './subscriptions.js';

it('stages the channel before watch and reconciles from the saved binding', async () => {
  const now = new Date('2026-12-20T12:00:00Z');
  const expiresAt = new Date('2026-12-20T13:00:00Z');
  const binding = { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt: now };
  const id = { fleetId: FLEET_ID, id: 'subscription' };
  const subscription: CalendarSubscription = {
    ...id, party: 'calendar', calendarId: 'watched@example.test', subscriberShipId: SHIP_ID, binding,
    nextCheckAt: now, syncToken: 'last-position', missedAt: null, refusal: null,
  };
  let channel: CalendarChannel | undefined;
  const service = createCalendarService({
    callbackUrl: 'https://gateway.example/webhooks/calendar',
    clock: { now: () => now },
    newId: () => 'new-channel',
    newVerification: () => 'verification',
    hash: () => 'verification-hash',
    authorize: () => Promise.resolve({ kind: 'authorized', binding, accessToken: 'fixture' }),
    subscriptions: {
      add: () => Promise.resolve(),
      get: () => Promise.resolve(subscription),
      find: () => Promise.resolve(subscription),
      remove: () => Promise.resolve(),
      refuse: () => Promise.resolve(),
      schedule: () => Promise.resolve(),
      locked: (_id, run) => run(),
    },
    channels: {
      forSubscription: () => Promise.resolve(channel === undefined ? [] : [channel]),
      stage: (staged) => { channel = staged; return Promise.resolve(); },
      bind: (_id, saved) => { if (channel !== undefined) channel = { ...channel, ...saved }; return Promise.resolve(true); },
      remove: () => Promise.resolve(),
    },
    provider: {
      watch: () => {
        expect(channel).toMatchObject({ subscriptionId: id.id, resourceId: null, verificationHash: 'verification-hash' });
        return Promise.resolve({ kind: 'watching', resourceId: 'provider-resource', providerCalendarId: subscription.calendarId, expiresAt });
      },
      stop: () => Promise.resolve({ kind: 'stopped' }),
    },
    sync: ({ subscription: used, resourceId }) => {
      expect(used.syncToken).toBe('last-position');
      expect(resourceId).toBe('provider-resource');
      return Promise.resolve('current');
    },
    deliver: () => Promise.resolve('accepted'),
  });

  await expect(service.reconcile(id)).resolves.toBe('accepted');
  expect(channel).toMatchObject({ resourceId: 'provider-resource', providerCalendarId: subscription.calendarId, expiresAt });
});
