import type { DriveChannelId, DriveSubscriptionId } from './drive-ids.js';
/** Coordinate the provider watch, durable cursor, and fleet send for each subscription. */
import type { Clock } from '../shared/clock.js';
import type { DriveChannel, DriveChannels } from './drive-channels.js';
import type { DriveGrantBinding, DriveSubscription, DriveSubscriptionAddress, DriveSubscriptionKey, DriveSubscriptions } from './subscriptions.js';

type Unsuccessful = { kind: 'refused' } | { kind: 'unavailable' };
type Authority = { kind: 'authorized'; binding: DriveGrantBinding; accessToken: string; url: string } | Unsuccessful;
type Watch = { kind: 'watching'; resourceId: string; expiresAt: Date } | Unsuccessful;
type Reconciled = 'accepted' | 'unavailable' | 'refused';

const RENEW_AHEAD_MS = 5 * 60_000;
const STAGING_MS = 60_000;
const RETRY_AFTER_MS = 30_000;

export function createDriveService(deps: {
  callbackUrl: string;
  clock: Clock;
  newChannelId: () => DriveChannelId;
  newSubscriptionId: () => DriveSubscriptionId;
  newVerification: () => string;
  hash: (text: string) => string;
  authorize: (key: DriveSubscriptionKey & { binding?: DriveGrantBinding }) => Promise<Authority>;
  authorizeCleanup: (subscription: DriveSubscription) => Promise<{ kind: 'authorized'; accessToken: string } | Unsuccessful>;
  subscriptions: Pick<DriveSubscriptions, 'add' | 'get' | 'find' | 'remove' | 'refuse' | 'schedule' | 'locked' | 'advance' | 'reset'>;
  channels: Pick<DriveChannels, 'forSubscription' | 'stage' | 'bind' | 'remove'>;
  provider: {
    start: (asked: { accessToken: string; signal?: AbortSignal | undefined }) => Promise<{ kind: 'position'; pageToken: string } | Unsuccessful>;
    watch: (asked: { pageToken: string; accessToken: string; channelId: string; callbackUrl: string; verification: string }) => Promise<Watch>;
    stop: (asked: { accessToken: string; channelId: string; resourceId: string }) => Promise<{ kind: 'stopped' } | Unsuccessful>;
  };
  sync: (input: { subscription: DriveSubscription; accessToken: string; position: string; url: string; signal?: AbortSignal | undefined }) => Promise<'current' | 'refused' | 'unavailable' | 'invalidPageToken'>;
  deliver: (subscription: DriveSubscription, signal?: AbortSignal) => Promise<Reconciled>;
}) {
  const after = (delay: number) => new Date(deps.clock.now().getTime() + delay);
  async function stop(channel: DriveChannel, accessToken: string): Promise<void> {
    const { fleetId, id, resourceId } = channel;
    if (resourceId === null || channel.expiresAt <= deps.clock.now() ||
        (await deps.provider.stop({ accessToken, channelId: id, resourceId })).kind === 'stopped') {
      await deps.channels.remove({ fleetId, id });
    }
  }

  async function stopAll(subscription: DriveSubscription, accessToken?: string): Promise<boolean> {
    const channels = await deps.channels.forSubscription({ fleetId: subscription.fleetId, id: subscription.id });
    const live = [];
    for (const channel of channels) {
      if (channel.resourceId === null || channel.expiresAt <= deps.clock.now()) {
        await deps.channels.remove({ fleetId: channel.fleetId, id: channel.id });
      } else {
        live.push({ fleetId: channel.fleetId, id: channel.id, resourceId: channel.resourceId });
      }
    }
    if (live.length === 0) return true;
    const access = accessToken === undefined ? await deps.authorizeCleanup(subscription) : { kind: 'authorized' as const, accessToken };
    if (access.kind === 'unavailable') return false;
    let isComplete = true;
    for (const { fleetId, id, resourceId } of live) {
      const result = access.kind === 'authorized'
        ? await deps.provider.stop({ accessToken: access.accessToken, channelId: id, resourceId })
        : access;
      if (result.kind === 'unavailable') {
        isComplete = false;
      } else {
        // A removed grant or a definite Google refusal leaves expiry as the only way to end the watch.
        await deps.channels.remove({ fleetId, id });
      }
    }
    return isComplete;
  }

  async function refuse(subscription: DriveSubscription, { reason, accessToken }: { reason: string; accessToken?: string }): Promise<'refused'> {
    await deps.subscriptions.refuse({ fleetId: subscription.fleetId, id: subscription.id }, reason);
    await stopAll(subscription, accessToken);
    return 'refused';
  }

  async function watch(subscription: DriveSubscription, input: { accessToken: string; pageToken: string }): Promise<Watch> {
    const { fleetId, id: subscriptionId } = subscription;
    const id = deps.newChannelId();
    const verification = deps.newVerification();
    await deps.channels.stage({ fleetId, id, subscriptionId, verificationHash: deps.hash(verification), resourceId: null, expiresAt: after(STAGING_MS) });
    const answer = await deps.provider.watch({
      ...input, channelId: id, verification,
      callbackUrl: `${deps.callbackUrl}/${fleetId}`,
    });
    if (answer.kind !== 'watching') return answer;
    if (await deps.channels.bind({ fleetId, id }, { resourceId: answer.resourceId, expiresAt: answer.expiresAt })) return answer;
    await deps.provider.stop({ accessToken: input.accessToken, channelId: id, resourceId: answer.resourceId });
    return { kind: 'unavailable' };
  }

  async function reconcile(id: DriveSubscriptionAddress, signal?: AbortSignal): Promise<Reconciled> {
    return await deps.subscriptions.locked(id, async (): Promise<Reconciled> => {
      const subscription = await deps.subscriptions.get(id);
      if (subscription === undefined) return 'accepted';
      await deps.subscriptions.schedule(id, after(RETRY_AFTER_MS));
      const isExpired = () => signal?.aborted === true;
      if (isExpired()) return 'unavailable';
      if (subscription.refusal !== null) {
        await stopAll(subscription);
        return 'refused';
      }
      const authority = await deps.authorize(subscription);
      if (isExpired()) return 'unavailable';
      if (authority.kind === 'unavailable') return 'unavailable';
      if (authority.kind === 'refused') {
        return refuse(subscription, { reason: 'The subscription lost authority' });
      }
      const { accessToken, url } = authority;
      let position = subscription.position;
      let scanned: Awaited<ReturnType<typeof deps.sync>> | undefined;
      if (position !== null) {
        scanned = await deps.sync({ subscription, accessToken, url, position, signal });
        if (isExpired()) return 'unavailable';
        if (scanned === 'invalidPageToken') {
          if (!(await deps.subscriptions.reset(id, { from: position, at: deps.clock.now(), reason: scanned }))) return 'unavailable';
          position = null;
        } else {
          position = (await deps.subscriptions.get(id))?.position ?? position;
        }
      }
      if (scanned === 'refused') return refuse(subscription, { reason: 'Google refused access to Drive changes', accessToken });
      if (scanned === 'unavailable') return 'unavailable';

      const channels = await deps.channels.forSubscription(id);
      if (isExpired()) return 'unavailable';
      const current = position === null ? undefined : channels.find(({ expiresAt, resourceId }) =>
        resourceId !== null && expiresAt > after(RENEW_AHEAD_MS));
      const isBaselineNeeded = position === null;
      if (position === null) {
        const baseline = await deps.provider.start({ accessToken, signal });
        if (isExpired()) return 'unavailable';
        if (baseline.kind === 'refused') return refuse(subscription, { reason: 'Google refused the Drive baseline', accessToken });
        if (baseline.kind === 'unavailable') return 'unavailable';
        const now = deps.clock.now();
        if (!(await deps.subscriptions.advance(id, {
          from: null, to: baseline.pageToken, pending: [], membership: [], at: after(RETRY_AFTER_MS), syncedAt: now,
        }))) return 'unavailable';
        position = baseline.pageToken;
      }
      if (isExpired()) return 'unavailable';
      const watched = current?.resourceId != null
        ? { kind: 'watching' as const, resourceId: current.resourceId, expiresAt: current.expiresAt }
        : await watch(subscription, { accessToken, pageToken: position });
      if (isExpired()) return 'unavailable';
      if (watched.kind === 'unavailable') return 'unavailable';
      if (watched.kind === 'refused') return refuse(subscription, { reason: 'Google refused the Drive watch', accessToken });
      if (isBaselineNeeded) {
        const caughtUp = await deps.sync({ subscription, accessToken, url, position, signal });
        if (isExpired()) return 'unavailable';
        if (caughtUp === 'refused') return refuse(subscription, { reason: 'Google refused access to Drive changes', accessToken });
        if (caughtUp !== 'current') return 'unavailable';
      }
      const delivered = await deps.deliver(subscription, signal);
      if (delivered === 'refused') await stopAll(subscription, accessToken);
      if (delivered !== 'accepted') return delivered;
      for (const previous of channels) {
        if (isExpired()) return 'unavailable';
        if (previous.id !== current?.id) await stop(previous, accessToken);
      }
      if (isExpired()) return 'unavailable';
      await deps.subscriptions.schedule(id, new Date(watched.expiresAt.getTime() - RENEW_AHEAD_MS));
      return 'accepted';
    }) ?? 'unavailable';
  }

  return {
    reconcile,
    async subscribe(key: DriveSubscriptionKey): Promise<Reconciled> {
      const authority = await deps.authorize(key);
      if (authority.kind !== 'authorized') return authority.kind;
      await deps.subscriptions.add({ ...key, id: deps.newSubscriptionId(), binding: authority.binding, nextCheckAt: deps.clock.now() });
      const stored = await deps.subscriptions.find(key);
      return stored === undefined ? 'unavailable' : reconcile({ fleetId: stored.fleetId, id: stored.id });
    },
    async unsubscribe(key: DriveSubscriptionKey): Promise<Reconciled> {
      const stored = await deps.subscriptions.find(key);
      if (stored === undefined) return 'accepted';
      const id = { fleetId: stored.fleetId, id: stored.id };
      return await deps.subscriptions.locked(id, async (): Promise<Reconciled> => {
        const subscription = await deps.subscriptions.get(id);
        if (subscription === undefined) return 'accepted';
        await deps.subscriptions.refuse(id, 'The ship unsubscribed');
      if (!(await stopAll(subscription))) return 'unavailable';
        await deps.subscriptions.remove(id);
        return 'accepted';
      }) ?? 'unavailable';
    },
    async status(key: DriveSubscriptionKey) {
      const stored = await deps.subscriptions.find(key);
      if (stored === undefined) return undefined;
      const authority = await deps.authorize(stored);
      if (authority.kind !== 'authorized') return undefined;
      return {
        isCurrent: stored.position !== null && stored.refusal === null,
        missedWindow: stored.missedAt === null ? null : { since: stored.missedSince?.toISOString() ?? null, at: stored.missedAt.toISOString(), reason: stored.missedReason },
        refusal: stored.refusal,
      };
    },
  };
}
