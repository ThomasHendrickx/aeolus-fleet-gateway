/**
 * A signed-in person's person ship, which the gateway crews for their
 * messaging (decisions 0054, 0057): the fleet's calls it makes as their
 * account, and the one crew every client of the person shares.
 */
import type { MediaId, MediaMetadata, DeliveryId, DeliveryState, FleetId, MeetingId, MessageId, ShipId, ShipKind } from '@aeolus-fleet/common';

import type { ActorCredential } from '../actors/credential-of.js';
import type { FleetRefusal } from '../connection/ports.js';
import type { DiscoveredStatement, DiscoveredSummary } from '../mcp-in/ports.js';
import type { Result } from '../shared/result.js';
import type { Place } from './item-outcome.js';
import type { Routing } from './routing.js';
import type { WakeJob } from './wake-job.js';
import type { ListedShip } from './your-fleet.js';

/** A call the gateway makes for an account: the account's token beside the gateway's own crew token, so the account acts through the gateway's ship. */
export interface AccountCall {
  readonly crewToken: string;
  readonly accountToken: string;
  readonly shipId: ShipId;
}

/** Outbound port: the fleet's calls for an account's own person ship (aeolus-fleet #990). */
export interface AccountDoor {
  /** A new starting prompt for the ship while it awaits crew: its secret. */
  startingPrompt(call: AccountCall): Promise<Result<{ secret: string }, FleetRefusal>>;
  /** Frees the ship from the crew that has it, so it can be crewed again. */
  release(call: AccountCall): Promise<Result<undefined, FleetRefusal>>;
}

/** The crew token the gateway holds for a person ship: one crew, shared by every client of its person. */
export interface PersonCrew {
  readonly fleetId: FleetId;
  readonly shipId: ShipId;
  readonly crewToken: string;
  readonly crewedAt: Date;
}

/** A person ship, by its fleet and id. */
export interface PersonShip {
  readonly fleetId: FleetId;
  readonly shipId: ShipId;
}

export interface PersonCrews {
  /** The person ships it holds a crew for, of every fleet, by fleet and ship, after the one given (wake a person, W7). */
  crewed(page: { after: PersonShip | null; limit: number }): Promise<PersonShip[]>;
  find(fleetId: FleetId, shipId: ShipId): Promise<PersonCrew | undefined>;
  save(crew: PersonCrew): Promise<void>;
  /** Forgets a crew that no longer works, as when its lease ended, so the ship is crewed again. */
  drop(fleetId: FleetId, shipId: ShipId): Promise<void>;
}

/**
 * Outbound port: the lock of each person ship's waiter, held by one gateway
 * instance at a time (wake a person, W9). An instance that loses its hold,
 * as when its connection to the database ends, loses every lock it held.
 */
export interface WaiterLocks {
  /** Takes the ship's lock unless another instance holds it: whether it holds it now. */
  take(ship: PersonShip): Promise<boolean>;
  give(ship: PersonShip): Promise<void>;
  /** Hears each loss of every lock this instance held. */
  onLost(listener: () => void): void;
}

/** A change to a person ship's inbox: its pages read it again (wake a person, #1014). */
export interface InboxChange {
  readonly fleetId: FleetId;
  readonly shipId: ShipId;
}

/** Outbound port: tells every gateway instance that a person ship's inbox changed, carrying nothing of it. */
export interface InboxChanges {
  tell(change: InboxChange): Promise<void>;
}

/**
 * Outbound port: tells every gateway instance that a delivery the gateway
 * held as waiting waits no more, so none of them lists it waiting
 * (aeolus-fleet #1647).
 */
export interface LetGoDeliveries {
  tell(deliveryId: DeliveryId): Promise<void>;
}

/** A delivery to the person ship, as the fleet's push receive hands it. */
export interface PersonDelivery {
  readonly deliveryId: DeliveryId;
  readonly messageId: MessageId;
  readonly senderShipId: ShipId;
  readonly senderName: string;
  readonly contentType: string;
  readonly payload: string;
  readonly media?: readonly MediaMetadata[] | undefined;
  /** The headline of a question (its title), a step (its title), an alert or a notice, read at the edge; none for any other message. */
  readonly headline: string | null;
  /** The uuid of the question it asks (decision 0038): a question's own, a replacement's new one; none for any other message. */
  readonly askedQuestionId: string | null;
  /** The uuid of the question it withdraws or replaces, from the same asker; none for any other message. */
  readonly withdrawnQuestionId: string | null;
  /** The uuid of the step it asks (Bridge, CC14): a step's own, a step replacement's new one; none for any other message. */
  readonly stepId: string | null;
  /** The uuid of the step it withdraws or replaces, from the same asker; none for any other message. */
  readonly withdrawnStepId: string | null;
  /** The option the asker picks on the question it asks (decision 0038); none for any other message. */
  readonly pick: number | null;
  /** The link where the step it asks is done (Bridge, CC14), an http or https URL; none for a step without one, or any other message. */
  readonly stepLink: string | null;
  readonly sentAt: Date;
  readonly inReplyTo: MessageId | null;
  /** The meeting its message was contributed to or tells of; none outside a meeting (decision 0061). */
  readonly meetingId: MeetingId | null;
  /** Whether the ship that sent it is crewed, awaits its crew or is retired, as core says on every delivery. */
  readonly senderStatus: 'awaitingCrew' | 'crewed' | 'retired';
}

/** A delivery as the person ship's push receive hands it: with the last number it was handed with under this lease, null while never handed (decision 0040). */
export interface PushedPersonDelivery extends PersonDelivery {
  readonly handOverNumber: number | null;
}

/** A delivery as the person ship's record answers it: with its state; in a sealed fleet, a payload whose key cannot be had is empty and marked unreadable. */
export interface RecordedPersonDelivery extends PersonDelivery {
  readonly state: DeliveryState;
  readonly isPayloadUnreadable: boolean;
}

/** A page of the person ship's record, newest first, and the cursor of the next; null on the last. */
export interface RecordPage {
  readonly items: readonly RecordedPersonDelivery[];
  readonly nextCursor: DeliveryId | null;
}

/** A message of a person ship's exchange with one other ship, whole, from either ship; on the person's own, where the other ship's delivery of it stands. */
export interface ExchangeMessage {
  readonly messageId: MessageId;
  readonly senderShipId: ShipId;
  /** Empty when the fleet cannot unseal it now (isPayloadUnreadable). */
  readonly payload: string;
  readonly media?: readonly MediaMetadata[] | undefined;
  readonly isPayloadUnreadable: boolean;
  readonly contentType: string;
  readonly inReplyTo: MessageId | null;
  /** ISO 8601 in UTC. */
  readonly sentAt: string;
  readonly deliveryState: DeliveryState | null;
  /** On a message the person ship received, its own delivery of it, whatever its state; null on its own message. */
  readonly receivedDelivery: { readonly deliveryId: DeliveryId; readonly state: DeliveryState } | null;
}

/** Where a page of an exchange starts: the newest, older than a delivery, newer than a delivery, or around one message. */
export type ExchangeStart =
  | { readonly kind: 'newest' }
  | { readonly kind: 'before'; readonly cursor: DeliveryId }
  | { readonly kind: 'after'; readonly cursor: DeliveryId }
  | { readonly kind: 'around'; readonly messageId: MessageId };

/** A page of an exchange, newest first, with the cursors to the older and newer messages; null while none lie that way. */
export interface ExchangePage {
  /** Core's newest send time removed by pruning, absent when none was removed. */
  readonly prunedUpTo?: string;
  readonly items: readonly ExchangeMessage[];
  readonly olderCursor: DeliveryId | null;
  readonly newerCursor: DeliveryId | null;
}

/** One exchange: the other ship, its unacknowledged and unseen plain message counts, and the newest message between them. */
export interface ExchangeSummary {
  readonly otherShipId: ShipId;
  readonly otherShipName: string;
  readonly otherShipType: string;
  readonly otherShipKind: ShipKind;
  readonly unacknowledged: number;
  readonly unseenPlainMessages: number;
  readonly newestMessage: Omit<ExchangeMessage, 'inReplyTo' | 'deliveryState' | 'receivedDelivery'>;
}

/** A page of the person ship's exchanges, newest first, and the cursor of the next; null on the last. */
export interface ExchangeList {
  readonly items: readonly ExchangeSummary[];
  readonly nextCursor: MessageId | null;
}

/** What a person ship may send to now, as the fleet's discover answers it: each ship by id and name, with what it offers, and each type. */
export interface PersonDiscovery {
  readonly ships: readonly { readonly id: ShipId; readonly name: string; readonly type: string; readonly kind: ShipKind; readonly statement: DiscoveredStatement }[];
  readonly types: readonly { readonly type: string; readonly reachable: number }[];
}

/** Compact discovery for choosing a recipient; full statements are read only when listing what ships offer. */
export interface PersonDiscoverySummaries {
  readonly ships: readonly (Omit<PersonDiscovery['ships'][number], 'statement'> & { readonly statement: DiscoveredSummary })[];
  readonly types: PersonDiscovery['types'];
}

/** Who a person's message is for: one ship by its name, any ship of a type, or every other participant of a meeting, a contribution (decision 0061). */
export type PersonSelector =
  | { readonly kind: 'ship'; readonly name: string }
  | { readonly kind: 'type'; readonly type: string }
  | { readonly kind: 'meeting'; readonly meetingId: MeetingId };

/** One ship selected for a conversation header, without listing send reach. */
export type ShipLookup = { readonly id: ShipId } | { readonly name: string };

/** The description core makes visible for one reachable ship. */
export interface ShipHeader {
  readonly id: ShipId;
  readonly name: string;
  readonly description: string | null;
}

/** Outbound port: the fleet's calls the gateway makes as the crew of a person ship. */
export interface PersonShipDoor {
  /** One reachable ship by name or id, without its full statement; absent and unreachable both answer null. */
  lookupHeader(crewToken: string, target: ShipLookup): Promise<Result<ShipHeader | null, FleetRefusal>>;
  /**
   * The current waiting count, without a waiting input. The lease stream
   * requests reads; the optional signal cancels an in-flight HTTP read.
   */
  inbox(crewToken: string, options?: { signal: AbortSignal }): Promise<Result<{ waiting: number }, FleetRefusal>>;
  /**
   * The ship's deliveries, up to max, its own held ones again first;
   * shouldSkipHanded leaves the handed ones out before the limit, so a new
   * one is not shut out by held ones, and excluding leaves out the ones the
   * crew took already, so it reaches past them.
   */
  pushReceive(crewToken: string, take: { max: number; shouldSkipHanded?: boolean; excluding?: readonly DeliveryId[]; onRecordedContributions?: (deliveryIds: readonly DeliveryId[]) => void }): Promise<Result<PushedPersonDelivery[], FleetRefusal>>;
  /** A page of the ship's record (Bridge, CC12): its deliveries in every state and across its leases, newest first, after the cursor; records nothing. */
  record(crewToken: string, page: { cursor: DeliveryId | null; limit: number }): Promise<Result<RecordPage, FleetRefusal>>;
  /** A page of the ship's exchange with one other ship (aeolus-fleet exchange-read): both ways, whole, newest first; records nothing. */
  exchange(crewToken: string, asked: { otherShipId: ShipId; start: ExchangeStart; limit: number }): Promise<Result<ExchangePage, FleetRefusal>>;
  /** A page of the ship's exchanges, newest first, from core's rollup; records nothing. */
  exchanges(crewToken: string, page: { cursor: MessageId | null; limit: number }): Promise<Result<ExchangeList, FleetRefusal>>;
  /** Acknowledges the other ship's plain messages to the ship up to one message, in one call: how many it acknowledged; questions, steps, alerts and notices stay as they are. */
  ackUpTo(crewToken: string, seen: { otherShipId: ShipId; messageId: MessageId }): Promise<Result<{ acknowledged: number }, FleetRefusal>>;
  /** Acknowledges a delivery the person opened: their own act confirms it (interop 5.1). */
  ack(crewToken: string, deliveryId: DeliveryId): Promise<Result<undefined, FleetRefusal>>;
  /** Reads a delivery the ship acknowledged again, whole, while it is not handled, recording nothing (decision 0040). */
  delivery(crewToken: string, deliveryId: DeliveryId): Promise<Result<PersonDelivery, FleetRefusal>>;
  /** Sends the person's answer to the sender, in reply to its message, once under its key. */
  reply(crewToken: string, reply: { to: ShipId; inReplyTo: MessageId; contentType: string; payload: string; idempotencyKey: string }): Promise<Result<{ messageId: MessageId }, FleetRefusal>>;
  /** Reports the person dealt with the delivery. */
  handled(crewToken: string, deliveryId: DeliveryId): Promise<Result<undefined, FleetRefusal>>;
  /** Hands the delivery over to the person with its number, naming the channel the wake went through (interop 5.1). */
  handed(crewToken: string, handOver: { deliveryId: DeliveryId; handOverNumber: number; channel: HandOverChannel }): Promise<Result<'handed' | 'acknowledged' | 'undeliverable', FleetRefusal>>;
  /** The ship's own name, as the fleet knows it. */
  whoami(crewToken: string): Promise<Result<{ name: string; fleetId: FleetId; shipId: ShipId }, FleetRefusal>>;
  /** The ships and types the ship may send to now: the fleet checks its scopes and the network rules. */
  discover(crewToken: string): Promise<Result<PersonDiscoverySummaries, FleetRefusal>>;
  /** The current full statement of one reachable ship, or null when it left reach. */
  lookup(crewToken: string, shipId: ShipId): Promise<Result<{ shipId: ShipId; statement: DiscoveredStatement } | null, FleetRefusal>>;
  /** Sends the person's own message, once under its key. */
  send(crewToken: string, message: { to: PersonSelector; callId?: MessageId; media?: readonly MediaId[] | undefined; contentType: string; payload: string; idempotencyKey: string }): Promise<Result<{ messageId: MessageId }, FleetRefusal>>;
}

/**
 * A delivery a person opened, as the gateway keeps it until they deal with
 * it (Q28 (a)): what their answer needs once the delivery is acknowledged,
 * its message and sender, and what their inbox lists, its title and when it
 * was sent, and the questions it asks and withdraws, never its payload. It is the person ship's, so every client of
 * the person finds it.
 */
export interface OpenedDelivery {
  readonly fleetId: FleetId;
  readonly shipId: ShipId;
  readonly deliveryId: DeliveryId;
  readonly messageId: MessageId;
  readonly senderShipId: ShipId;
  readonly from: string;
  readonly title: string;
  /** Its content type, which names its job (Bridge, CC10); none for one opened before the gateway kept it. */
  readonly contentType: string | null;
  /** The uuid of the question it asks, and of the one it withdraws or replaces (decision 0038), as its payload named them; none otherwise. */
  readonly askedQuestionId: string | null;
  readonly withdrawnQuestionId: string | null;
  /** The uuid of the step it asks, and of the one it withdraws or replaces (Bridge, CC14), as its payload named them; none otherwise. */
  readonly stepId: string | null;
  readonly withdrawnStepId: string | null;
  /** The link where the step it asks is done, as its payload named it; none for a step without one, one opened before the gateway kept it, or any other message. */
  readonly stepLink: string | null;
  /** Where the person opened it, so a row says Seen in Bridge; none for one opened before the gateway kept it. */
  readonly openedIn: Place | null;
  readonly sentAt: Date;
  readonly openedAt: Date;
}

/** Outbound port: the deliveries people opened, by fleet, person ship and delivery. */
export interface OpenedDeliveries {
  /** Keeps it, or keeps it as last opened when it was opened before. */
  save(opened: OpenedDelivery): Promise<void>;
  find(fleetId: FleetId, opened: { shipId: ShipId; deliveryId: string }): Promise<OpenedDelivery | undefined>;
  /** The person ship's, oldest opened first. */
  list(fleetId: FleetId, shipId: ShipId): Promise<OpenedDelivery[]>;
  /** Forgets it once the person dealt with it. */
  remove(fleetId: FleetId, opened: { shipId: ShipId; deliveryId: string }): Promise<void>;
}

/** The channels a person may turn on to be woken (wake a person, W1), as a hand-over names them. */
export type WakeChannelName = 'email' | 'web-push';

/**
 * Outbound port: a place beyond the gateway's pages that shows the person's
 * deliveries itself, as Slack does for a linked person (gateway scopes
 * 9.5): it hands each one it shows, so no channel wakes for it (W3).
 */
export interface ShownElsewhere {
  /**
   * Finishes what an earlier wake left unfinished, then shows what it shows
   * of the fresh deliveries, as the person routed their jobs (Bridge,
   * section 8): the ones it showed, and whether any is left unfinished, so
   * the wake is tried again.
   */
  show(ship: PersonShip, wake: { crewToken: string; fresh: readonly PushedPersonDelivery[]; routing: Routing }): Promise<Result<ShownThere, FleetRefusal>>;
}

/** What a place beyond the pages showed at a wake. */
export interface ShownThere {
  readonly shown: ReadonlySet<DeliveryId>;
  readonly isAnyUnfinished: boolean;
}

/** What a delivery is handed to the person through: a wake's channel, a page of theirs in focus, which shows it (W6), or Slack, which shows it (gateway scopes 9.5). */
export type HandOverChannel = WakeChannelName | 'page' | 'slack';

/** Where what a wake is for waits: at the person's own ship, or at argo, for everyone allowed as argo (argo's inbox, AI4). */
export type WaitsAt = 'personShip' | 'argo';

/**
 * The window a wake belongs to: its key holds until a wake of the channel is
 * recorded, so a retry asks again with it. And where what it wakes for
 * waits: at argo, or at the person's own ship, with the fresh deliveries the
 * wake covers and the crew token of the ship's crew, so a channel can name
 * them and count what waits.
 */
export type WakeWindow =
  | { readonly key: string; readonly waitsAt: 'argo' }
  | { readonly key: string; readonly waitsAt: 'personShip'; readonly crewToken: string; readonly deliveries: readonly PersonDelivery[] };

/**
 * Outbound port: one way to wake a person (wake a person, W1, W4): it says
 * only that something waits in the fleet, with Bridge's link, and
 * goes out at most once per its window (W3, W10).
 */
export interface WakeChannel {
  readonly name: WakeChannelName;
  /** The least time between two wakes it sends one person ship, from the gateway's configuration (W10). */
  readonly windowMs: number;
  /** Whether it reaches the person now, as web push does while a browser of theirs takes wakes; which jobs it wakes for is routed per job (Bridge, section 8). */
  isOn(ship: PersonShip): Promise<boolean>;
  /**
   * Sends the wake: whether it went out. A refusal for good (refused) cannot be fixed by trying again; unavailable can succeed later.
   * The window's key is the same for every try of one window, so a channel can send it once however often it is asked.
   */
  wake(ship: PersonShip, window: WakeWindow): Promise<Result<undefined, { kind: 'refused' | 'unavailable'; reason: string }>>;
}

/** Outbound port: when each channel last woke each person ship, so the window holds across restarts and instances (W3). */
export interface WakesSent {
  lastSentAt(ship: PersonShip, channel: WakeChannelName): Promise<Date | undefined>;
  record(wake: { ship: PersonShip; channel: WakeChannelName; sentAt: Date }): Promise<void>;
}

/** A page of a person in focus (wake a person, W6): by its own id, with when it was last seen in focus. */
export interface FocusedPage {
  readonly fleetId: FleetId;
  readonly shipId: ShipId;
  readonly pageId: string;
  readonly seenAt: Date;
}

/** Outbound port: the pages in focus of every gateway instance, so the waiter of a ship sees them wherever it runs. */
export interface FocusedPages {
  /** Keeps it, or keeps when it was seen anew. */
  save(page: FocusedPage): Promise<void>;
  remove(fleetId: FleetId, pageId: string): Promise<void>;
  /** Whether any page of the person ship's person was seen in focus since then. */
  isAnyInFocus(ship: PersonShip, since: Date): Promise<boolean>;
}

/**
 * A browser a person turned web push on in (wake a person, W8): its push
 * service's endpoint and keys, and the fleet's name its wakes say, as the
 * person's sign-in named it when they turned it on. A subscription its push
 * service said is gone takes no wake again, and Bridge's settings say so.
 */
export interface WebPushSubscription {
  readonly fleetId: FleetId;
  readonly shipId: ShipId;
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
  /** The browser, as its person sees it named, such as Firefox on Linux. */
  readonly browser: string;
  readonly fleetName: string;
  readonly addedAt: Date;
  readonly goneAt: Date | null;
}

/** Outbound port: the browsers each person turned web push on in, by fleet, person ship and endpoint. */
export interface WebPushSubscriptions {
  /** The person ship's, oldest added first. */
  list(fleetId: FleetId, shipId: ShipId): Promise<WebPushSubscription[]>;
  /** Keeps it, or keeps it anew when its endpoint was kept before. */
  save(subscription: WebPushSubscription): Promise<void>;
  /** Keeps it in place of the person ship's subscription at the endpoint its push service replaced, in one unit of work; keeps nothing when the person ship has none there. */
  replace(subscription: WebPushSubscription, replacedEndpoint: string): Promise<'replaced' | 'notFound'>;
  markGone(fleetId: FleetId, gone: { shipId: ShipId; endpoint: string; goneAt: Date }): Promise<void>;
  remove(fleetId: FleetId, removed: { shipId: ShipId; endpoint: string }): Promise<void>;
}

/**
 * What a web push wake says (W4): something waits in the fleet, by its name,
 * and the link to Bridge. A wake for argo's inbox says nothing more. The
 * person's own wake says the count of what waits on their person ship and,
 * for one delivery, its sender and job and the ids a client builds the
 * item's address from; for several, how many of each job. Never an item's
 * title, text, options or any payload text. A meeting event names its
 * meeting and event only, outside the waiting count and badge.
 */
export type Wake =
  | { readonly fleetName: string; readonly bridgeUrl: string; readonly waitsAt: 'meeting'; readonly fleetId: FleetId; readonly meetingId: MeetingId; readonly event: 'added' | 'mic' | 'ended' }
  | { readonly fleetName: string; readonly bridgeUrl: string; readonly waitsAt: 'argo' }
  | (PersonShipWake & { readonly senderName: string; readonly job: WakeJob; readonly deliveryId: DeliveryId; readonly senderShipId: ShipId; readonly fleetId: FleetId })
  | (PersonShipWake & { readonly jobs: Readonly<Record<WakeJob, number>> });

/** What every wake of the person's own ship says: the fleet, the link to Bridge, and the count of what waits (people.waitingCount). */
interface PersonShipWake {
  readonly fleetName: string;
  readonly bridgeUrl: string;
  readonly waitsAt: 'personShip';
  readonly count: number;
}

/** How a push service took a wake: sent, gone (it answered 404 or 410: the subscription ended), or failed otherwise. */
export type WebPushSent = 'sent' | 'gone' | 'failed';

/** Outbound port: sends a wake to one browser through its push service. */
export interface WebPush {
  send(subscription: WebPushSubscription, wake: Wake): Promise<WebPushSent>;
}

/** Outbound port: the fleet's active ships as the actor reads them (fleet.list), each with its kind, its crew's report and its open alerts; retired ships are not read. */
export interface ActiveShips {
  list(as: ActorCredential): Promise<Result<ListedShip[], FleetRefusal>>;
  /** How many ships the actor reads are in an alert, from the numbers the fleet counts itself: one read, whatever the number of ships. */
  alertCount(as: ActorCredential): Promise<Result<number, FleetRefusal>>;
}

/** How long the fleet keeps its finished history (decision 0066): its days, and from when messages are kept, each null for none. */
export interface Retention {
  readonly days: number | null;
  readonly keptFrom: string | null;
}

/** Outbound port: the fleet's retention as the actor reads it, one row of the fleet whatever its size. */
export interface FleetRetention {
  retention(as: ActorCredential): Promise<Result<Retention, FleetRefusal>>;
}

/** An MCP client signed in through the gateway as a person ship: its client's name, and until when its sign-in lives. */
export interface ConnectedChat {
  readonly name: string;
  readonly liveUntil: Date;
}

/** Outbound port: the MCP clients signed in as a person ship, one per token pair still active. */
export interface ConnectedChats {
  list(fleetId: FleetId, shipId: ShipId): Promise<ConnectedChat[]>;
}
