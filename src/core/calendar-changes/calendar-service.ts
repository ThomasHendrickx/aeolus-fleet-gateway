import type { CalendarChannelId, CalendarSubscriptionId } from './calendar-ids.js';
/** Coordinate the provider watch, durable cursor, and fleet send for each subscription. */
import type { Clock } from '../shared/clock.js';
import type { CalendarChannel, CalendarChannels } from './calendar-channels.js';
import type { CalendarGrantBinding, CalendarSubscription, CalendarSubscriptionAddress, CalendarSubscriptionKey, CalendarSubscriptions } from './subscriptions.js';

type Unsuccessful = { kind: 'refused' } | { kind: 'unavailable' };
type Authority = { kind: 'authorized'; binding: CalendarGrantBinding; accessToken: string } | Unsuccessful;
type Watch = { kind: 'watching'; resourceId: string; providerCalendarId: string; expiresAt: Date } | Unsuccessful;
type Reconciled = 'accepted' | 'unavailable' | 'refused';

const RENEW_AHEAD_MS = 5 * 60_000;
const STAGING_MS = 60_000;
const RETRY_AFTER_MS = 30_000;

export function createCalendarService(deps: {
  callbackUrl: string;
  clock: Clock;
  newChannelId: () => CalendarChannelId;
  newSubscriptionId: () => CalendarSubscriptionId;
  newVerification: () => string;
  hash: (text: string) => string;
  authorize: (key: CalendarSubscriptionKey & { binding?: CalendarGrantBinding }) => Promise<Authority>;
  subscriptions: Pick<CalendarSubscriptions, 'add' | 'get' | 'find' | 'remove' | 'refuse' | 'schedule' | 'locked'>;
  channels: Pick<CalendarChannels, 'forSubscription' | 'stage' | 'bind' | 'remove'>;
  provider: {
    watch: (asked: { calendarId: string; accessToken: string; channelId: string; callbackUrl: string; verification: string }) => Promise<Watch>;
    stop: (asked: { accessToken: string; channelId: string; resourceId: string }) => Promise<{ kind: 'stopped' } | Unsuccessful>;
  };
  sync: (input: { subscription: CalendarSubscription; accessToken: string; resourceId: string; providerCalendarId: string }) => Promise<'current' | 'refused' | 'unavailable'>;
  deliver: (subscription: CalendarSubscription) => Promise<Reconciled>;
}) {
  const after = (delay: number) => new Date(deps.clock.now().getTime() + delay);
  async function stop(channel: CalendarChannel, accessToken: string): Promise<void> {
    const { fleetId, id, resourceId } = channel;
    if (resourceId === null || channel.expiresAt <= deps.clock.now() ||
        (await deps.provider.stop({ accessToken, channelId: id, resourceId })).kind === 'stopped') {
      await deps.channels.remove({ fleetId, id });
    }
  }

  async function watch(subscription: CalendarSubscription, accessToken: string): Promise<Watch> {
    const { fleetId, id: subscriptionId, calendarId } = subscription;
    const id = deps.newChannelId();
    const verification = deps.newVerification();
    await deps.channels.stage({ fleetId, id, subscriptionId, verificationHash: deps.hash(verification), resourceId: null, providerCalendarId: null, expiresAt: after(STAGING_MS) });
    const answer = await deps.provider.watch({
      calendarId, accessToken, channelId: id, verification,
      callbackUrl: `${deps.callbackUrl}/${fleetId}`,
    });
    if (answer.kind !== 'watching') return answer;
    if (await deps.channels.bind({ fleetId, id }, { resourceId: answer.resourceId, providerCalendarId: answer.providerCalendarId, expiresAt: answer.expiresAt })) return answer;
    await deps.provider.stop({ accessToken, channelId: id, resourceId: answer.resourceId });
    return { kind: 'unavailable' };
  }

  async function reconcile(id: CalendarSubscriptionAddress): Promise<Reconciled> {
    return await deps.subscriptions.locked(id, async (): Promise<Reconciled> => {
      const subscription = await deps.subscriptions.get(id);
      if (subscription === undefined) return 'accepted';
      if (subscription.refusal !== null) return 'refused';
      await deps.subscriptions.schedule(id, after(RETRY_AFTER_MS));
      const authority = await deps.authorize(subscription);
      if (authority.kind === 'unavailable') return 'unavailable';
      if (authority.kind === 'refused') {
        await deps.subscriptions.refuse(id, 'The subscription lost authority');
        return 'refused';
      }
      const { accessToken } = authority;
      const channels = await deps.channels.forSubscription(id);
      const current = channels.find(({ expiresAt, resourceId }) => resourceId !== null && expiresAt > after(RENEW_AHEAD_MS));
      const watched = current?.resourceId != null && current.providerCalendarId !== null
        ? { kind: 'watching' as const, resourceId: current.resourceId, providerCalendarId: current.providerCalendarId, expiresAt: current.expiresAt }
        : await watch(subscription, accessToken);
      if (watched.kind === 'unavailable') return 'unavailable';
      if (watched.kind === 'refused') {
        await deps.subscriptions.refuse(id, 'Google refused the Calendar watch');
        return 'refused';
      }
      const scanned = await deps.sync({ subscription, accessToken, resourceId: watched.resourceId, providerCalendarId: watched.providerCalendarId });
      if (scanned === 'unavailable') return 'unavailable';
      if (scanned === 'refused') {
        await deps.subscriptions.refuse(id, 'Google refused access to Calendar changes');
        return 'refused';
      }
      const delivered = await deps.deliver(subscription);
      if (delivered !== 'accepted') return delivered;
      await deps.subscriptions.schedule(id, new Date(watched.expiresAt.getTime() - RENEW_AHEAD_MS));
      for (const previous of channels) {
        if (previous.id !== current?.id) await stop(previous, accessToken);
      }
      return 'accepted';
    }) ?? 'unavailable';
  }

  return {
    reconcile,
    async subscribe(key: CalendarSubscriptionKey): Promise<Reconciled> {
      const authority = await deps.authorize(key);
      if (authority.kind !== 'authorized') return authority.kind;
      await deps.subscriptions.add({ ...key, id: deps.newSubscriptionId(), binding: authority.binding, nextCheckAt: deps.clock.now() });
      const stored = await deps.subscriptions.find(key);
      return stored === undefined ? 'unavailable' : reconcile({ fleetId: stored.fleetId, id: stored.id });
    },
    async unsubscribe(key: CalendarSubscriptionKey): Promise<Reconciled> {
      const stored = await deps.subscriptions.find(key);
      if (stored === undefined) return 'accepted';
      const id = { fleetId: stored.fleetId, id: stored.id };
      return await deps.subscriptions.locked(id, async (): Promise<Reconciled> => {
        const channels = await deps.channels.forSubscription(id);
        const authority = await deps.authorize(stored);
        await deps.subscriptions.remove(id);
        if (authority.kind === 'authorized') {
          for (const channel of channels) await stop(channel, authority.accessToken);
        }
        return 'accepted';
      }) ?? 'unavailable';
    },
    async status(key: CalendarSubscriptionKey) {
      const stored = await deps.subscriptions.find(key);
      if (stored === undefined) return undefined;
      const authority = await deps.authorize(stored);
      if (authority.kind !== 'authorized') return undefined;
      return {
        isCurrent: stored.syncToken !== null && stored.refusal === null,
        missedWindow: stored.missedAt === null ? null : { since: stored.missedSince?.toISOString() ?? null, at: stored.missedAt.toISOString(), reason: stored.missedReason },
        refusal: stored.refusal,
      };
    },
  };
}
