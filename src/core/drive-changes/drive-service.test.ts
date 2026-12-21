import { driveChannelIdSchema, driveSubscriptionIdSchema } from './drive-ids.js';
import { expect, it } from 'vitest';

import { FLEET_ID, SHIP_ID } from '../../../test/support/fleet-fakes.js';
import { MATHILDE_SHIP_ID } from '../../../test/support/party-grant-fakes.js';
import { createDriveService } from './drive-service.js';
import type { DriveChannel } from './drive-channels.js';
import type { DriveSubscription } from './subscriptions.js';

function aDrive(outcomes: { sync?: 'refused'; deliver?: 'refused'; watch?: 'refused' } = {}) {
  const now = new Date('2026-12-20T12:00:00Z');
  const expiresAt = new Date('2026-12-20T13:00:00Z');
  const binding = { personShipId: MATHILDE_SHIP_ID, proxyShipId: SHIP_ID, signedInAt: now };
  const id = { fleetId: FLEET_ID, id: driveSubscriptionIdSchema.parse('a72e56cb-9fac-43a8-b823-dff913292fb1') };
  const subscription: DriveSubscription = {
    ...id, party: 'drive', folderId: 'watched@example.test', subscriberShipId: SHIP_ID, binding,
    nextCheckAt: now, position: 'last-position', syncedAt: null, missedSince: null, missedReason: null, missedAt: null, refusal: null,
  };
  const old: DriveChannel = {
    fleetId: FLEET_ID, id: driveChannelIdSchema.parse('ef452894-fdeb-4b24-bdd8-6261837d2115'), subscriptionId: id.id, verificationHash: 'old-hash',
    resourceId: 'provider-resource', expiresAt: new Date('2026-12-20T12:01:00Z'),
  };
  let channel: DriveChannel | undefined;
  const state: { stored: DriveSubscription | undefined; isAuthorized: boolean } = { stored: subscription, isAuthorized: true };
  const actions: string[] = [];
  const providerState = { isStopAvailable: true };
  const removed = new Set<string>();
  const service = createDriveService({
    callbackUrl: 'https://gateway.example/webhooks/drive',
    clock: { now: () => now },
    newChannelId: () => driveChannelIdSchema.parse('207b874a-624e-48f0-b706-78ec149a20ee'),
    newSubscriptionId: () => id.id,
    newVerification: () => 'verification',
    hash: () => 'verification-hash',
    authorize: () => Promise.resolve(state.isAuthorized ? { kind: 'authorized', binding, accessToken: 'fixture', url: 'https://drivemcp.googleapis.com/mcp/v1self' } : { kind: 'refused' }),
    authorizeCleanup: () => Promise.resolve({ kind: 'authorized', accessToken: 'fixture' }),
    subscriptions: {
      add: (record) => { state.stored = { ...subscription, ...record, position: null }; return Promise.resolve(); },
      get: () => Promise.resolve(state.stored),
      find: () => Promise.resolve(state.stored),
      remove: () => { state.stored = undefined; return Promise.resolve(); },
      refuse: (_id, refusal) => {
        if (state.stored !== undefined) state.stored = { ...state.stored, refusal };
        return Promise.resolve();
      },
      schedule: () => Promise.resolve(),
      locked: (_id, run) => run(),
      advance: (_id, page) => {
        if (state.stored?.position !== page.from) return Promise.resolve(false);
        state.stored = { ...state.stored, position: page.to };
        return Promise.resolve(true);
      },
      reset: () => Promise.resolve(false),
    },
    channels: {
      forSubscription: () => Promise.resolve((channel === undefined ? [old] : [channel, old]).filter(({ id }) => !removed.has(id))),
      stage: (staged) => { channel = staged; return Promise.resolve(); },
      bind: (_id, saved) => { if (channel !== undefined) channel = { ...channel, ...saved }; return Promise.resolve(true); },
      remove: ({ id }) => { removed.add(id); return Promise.resolve(); },
    },
    provider: {
      start: () => Promise.resolve({ kind: 'position', pageToken: 'last-position' }),
      watch: ({ pageToken }) => {
        expect(pageToken).toBe('last-position');
        if (outcomes.watch === 'refused') return Promise.resolve({ kind: 'refused' });
        expect(channel).toMatchObject({ subscriptionId: id.id, resourceId: null, verificationHash: 'verification-hash' });
        return Promise.resolve({ kind: 'watching', resourceId: 'provider-resource', expiresAt });
      },
      stop: ({ channelId }) => {
        actions.push(`stop ${channelId}`);
        return Promise.resolve({ kind: providerState.isStopAvailable ? 'stopped' : 'unavailable' });
      },
    },
    sync: ({ position }) => {
      expect(position).toBe('last-position');
      return Promise.resolve(outcomes.sync ?? 'current');
    },
    deliver: () => { actions.push('deliver'); return Promise.resolve(outcomes.deliver ?? 'accepted'); },
  });

  return { service, id, state, old, subscription, actions, expiresAt, providerState, channel: () => channel };
}

it('overlaps channels at renewal and reconciles from the saved position before stopping the old watch', async () => {
  const { service, id, old, actions, expiresAt, channel } = aDrive();
  await expect(service.reconcile(id)).resolves.toBe('accepted');
  expect(actions).toEqual(['deliver', `stop ${old.id}`]);
  expect(channel()).toMatchObject({ resourceId: 'provider-resource', expiresAt });
});

it('saves a subscription under the authorized grant and establishes its watch', async () => {
  const { service, state, subscription, channel } = aDrive();
  state.stored = undefined;

  await expect(service.subscribe(subscription)).resolves.toBe('accepted');
  expect(state.stored).toMatchObject({ binding: subscription.binding, position: 'last-position' });
  expect(channel()).toMatchObject({ subscriptionId: subscription.id, resourceId: 'provider-resource' });
});

it('does not save a subscription when authority is refused', async () => {
  const { service, state, subscription, channel } = aDrive();
  state.stored = undefined;
  state.isAuthorized = false;

  await expect(service.subscribe(subscription)).resolves.toBe('refused');
  expect(state.stored).toBeUndefined();
  expect(channel()).toBeUndefined();
});

it('removes its own subscription and stops its provider watch', async () => {
  const { service, state, subscription, actions, old } = aDrive();

  await expect(service.unsubscribe(subscription)).resolves.toBe('accepted');
  expect(state.stored).toBeUndefined();
  expect(actions).toEqual([`stop ${old.id}`]);
});

it('shows the recorded missed window only while the original authority holds', async () => {
  const { service, state, subscription } = aDrive();
  const missedSince = new Date('2026-12-20T11:00:00Z');
  const missedAt = new Date('2026-12-20T12:15:00Z');
  state.stored = { ...subscription, missedSince, missedAt, missedReason: 'invalidPageToken' };

  await expect(service.status(subscription)).resolves.toEqual({
    isCurrent: true, missedWindow: { since: missedSince.toISOString(), at: missedAt.toISOString(), reason: 'invalidPageToken' }, refusal: null,
  });
  state.isAuthorized = false;
  await expect(service.status(subscription)).resolves.toBeUndefined();
});

it('stops existing watches when a subscription loses fleet authority', async () => {
  const { service, state, id, old, actions } = aDrive();
  state.isAuthorized = false;

  await expect(service.reconcile(id)).resolves.toBe('refused');
  expect(actions).toEqual([`stop ${old.id}`]);
});

it('stops its watches when unsubscribing after losing fleet authority', async () => {
  const { service, state, subscription, old, actions } = aDrive();
  state.isAuthorized = false;

  await expect(service.unsubscribe(subscription)).resolves.toBe('accepted');
  expect(actions).toEqual([`stop ${old.id}`]);
  expect(state.stored).toBeUndefined();
});

it('stops the old watch when Google refuses its replacement', async () => {
  const { service, id, old, actions } = aDrive({ watch: 'refused' });

  await expect(service.reconcile(id)).resolves.toBe('refused');
  expect(actions).toEqual([`stop ${old.id}`]);
});

it('stops the old watch when Google refuses access before renewal', async () => {
  const { service, id, old, actions } = aDrive({ sync: 'refused' });

  await expect(service.reconcile(id)).resolves.toBe('refused');
  expect(actions).toEqual([`stop ${old.id}`]);
});

it('stops old and newly bound watches when the fleet refuses a delivery', async () => {
  const { service, id, old, channel, actions } = aDrive({ deliver: 'refused' });

  await expect(service.reconcile(id)).resolves.toBe('refused');
  expect(actions).toEqual(['deliver', `stop ${channel()?.id}`, `stop ${old.id}`]);
});

it('retries an interrupted channel stop after refusal without delivering changes', async () => {
  const { service, state, id, old, providerState, actions } = aDrive();
  state.isAuthorized = false;
  providerState.isStopAvailable = false;

  await expect(service.reconcile(id)).resolves.toBe('refused');
  providerState.isStopAvailable = true;
  await expect(service.reconcile(id)).resolves.toBe('refused');
  await expect(service.reconcile(id)).resolves.toBe('refused');
  expect(actions).toEqual([`stop ${old.id}`, `stop ${old.id}`]);
});

it('preserves the channel address for retry when an unsubscribe stop is unavailable', async () => {
  const { service, state, old, subscription, providerState, actions } = aDrive();
  state.isAuthorized = false;
  providerState.isStopAvailable = false;

  await expect(service.unsubscribe(subscription)).resolves.toBe('unavailable');
  expect(state.stored?.refusal).toBe('The ship unsubscribed');
  providerState.isStopAvailable = true;
  await expect(service.unsubscribe(subscription)).resolves.toBe('accepted');
  expect(state.stored).toBeUndefined();
  expect(actions).toEqual([`stop ${old.id}`, `stop ${old.id}`]);
});
