/**
 * The fleet's ship calls over its REST API (`/api/v1`), as any ship that is
 * not TypeScript-bound may make them: the gateway uses the public API like
 * any client. A refusal reads as the fleet's code and message. While the
 * fleet is busy (nothing stored), each call is made again by itself with the
 * same body, after each of the busy waits (each drawn by `busyWaitMs`).
 */
import { setTimeout as wait } from 'node:timers/promises';

import {
  ACCOUNT_TOKEN_HEADER,
  ackUpToOutputSchema,
  exchangeOutputSchema,
  exchangesOutputSchema,
  ON_BEHALF_OF_HEADER,
  shipOutputSchema,
  setVerifiedFactsOutputSchema,
  busyWaitMs,
  commissionShipOutputSchema,
  discoverOutputSchema,
  lookupOutputSchema,
  FLEET_BUSY_WAITS_MS,
  handedOutputSchema,
  idSchema,
  inboxOutputSchema,
  meetingOutputSchema,
  openCallOutputSchema,
  ackMeetingUpToOutputSchema,
  requestMicOutputSchema,
  meetingsOutputSchema,
  openMeetingOutputSchema,
  meetingChangedOutputSchema,
  pushReceiveOutputSchema,
  putMediaOutputSchema,
  scopesOutputSchema,
  deliveryOutputSchema,
  receiveOutputSchema,
  sentMessageOutputSchema,
  questionSchema,
  isQuestionContentType,
  withdrawalOf,
  sendOutputSchema,
  shipDetailOutputSchema,
  startingPromptOutputSchema,
  type MeetingOutput,
  type Party,
  type ReceivedDelivery,
  type ShipId,
  isStepReplacementContentType,
  isStepWithdrawalContentType,
  recordOutputSchema,
  stepReplacementSchema,
  stepSchema,
  stepWithdrawalSchema,
} from '@aeolus-fleet/common';
import { z } from 'zod';

import type { FleetDoor, FleetRefusal, GatewayInbox, SendReachDoor } from '../../core/connection/ports.js';
import type { CallSender, Discovery, ReplyReceiver, SentMessages } from '../../core/mcp-in/ports.js';
import type { MeetingCallDoor } from '../../core/meetings/meeting-calls.js';
import type { MeetingControls } from '../../core/meetings/control-ports.js';
import type { MeetingRead, MeetingShip, OwnMicChange, PersonMeetingDoor } from '../../core/meetings/ports.js';
import type { ProxyShipCrew } from '../../core/mcp-out/hand-call.js';
import type { StatementDoor } from '../../core/mcp-out/state-party.js';
import type { ProxyShipDoor } from '../../core/parties/ports.js';
import { jobOf } from '../../core/people/item-job.js';
import type { AccountDoor, PersonDelivery, PersonShipDoor } from '../../core/people/ports.js';
import type { Owners } from '../../core/requests/ports.js';
import { err, ok, type Result } from '../../core/shared/result.js';

const refusalSchema = z.object({ code: z.string(), message: z.string() });

/** The fleet's code for a call it could not start: nothing was stored, so the same call may be made again. */
const FLEET_BUSY = 'SERVICE_UNAVAILABLE';

/** Where the gateway says its ships run: on a server the operator runs. */
const LOCATION = { kind: 'SERVER' } as const;

/** The harness the gateway states when it registers a ship: it is software, not a model. */
const HARNESS = 'aeolus-gateway';

/** One call to the fleet. */
interface FleetCall<T> {
  path: string;
  method: 'GET' | 'POST';
  crewToken?: string;
  /** The account a call is made for, beside the gateway's crew token (decision 0057). */
  accountToken?: string;
  /** The ship a read is made on behalf of (fleet:on-behalf): it answers within that ship's read reach (decision 0034). */
  onBehalfOf?: ShipId;
  body?: unknown;
  file?: { bytes: Uint8Array<ArrayBuffer>; contentType: string; name: string; idempotencyKey: string };
  answers: z.ZodType<T>;
  /** Ends a call that waits, such as pushReceive, once it aborts. */
  signal?: AbortSignal;
}

/** Where the fleet answers, how long to wait before each next call while it is busy, the draw for each wait, and how a drawn wait is waited. */
interface Door {
  fleetUrl: string;
  busyWaitsMs: readonly number[];
  random: () => number;
  wait: (waitMs: number) => Promise<void>;
}

async function callFleet<T>({ fleetUrl, busyWaitsMs, random, wait: waitBusy }: Door, request: FleetCall<T>): Promise<Result<T, FleetRefusal>> {
  for (const waitMs of busyWaitsMs) {
    const answered = await callOnce(fleetUrl, request);
    if (answered.isOk || answered.error.code !== FLEET_BUSY) {
      return answered;
    }
    await waitBusy(busyWaitMs(waitMs, random));
  }
  return callOnce(fleetUrl, request);
}

async function callOnce<T>(fleetUrl: string, request: FleetCall<T>): Promise<Result<T, FleetRefusal>> {
  const headers: Record<string, string> = {};
  if (request.crewToken !== undefined) {
    headers.authorization = `Bearer ${request.crewToken}`;
  }
  if (request.accountToken !== undefined) {
    headers[ACCOUNT_TOKEN_HEADER] = request.accountToken;
  }
  if (request.onBehalfOf !== undefined) {
    headers[ON_BEHALF_OF_HEADER] = request.onBehalfOf;
  }
  if (request.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (request.file) {
    headers['content-type'] = request.file.contentType;
    headers['content-length'] = String(request.file.bytes.length);
    headers['aeolus-media-name'] = encodeURIComponent(request.file.name);
    headers['idempotency-key'] = request.file.idempotencyKey;
  }
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(`${fleetUrl}/api/v1${request.path}`, {
      method: request.method,
      headers,
      body: request.file?.bytes ?? (request.body === undefined ? undefined : JSON.stringify(request.body)),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
    body = await response.json();
  } catch (error) {
    return err({ code: 'UNAVAILABLE', message: `The fleet did not answer: ${error instanceof Error ? error.message : String(error)}` });
  }
  return response.ok ? ok(request.answers.parse(body)) : err(refusalSchema.parse(body));
}

/** A delivery to a person ship as the gateway shows it, with its headline and the questions and steps it asks and withdraws read from its payload. */
function personDeliveryOf({ deliveryId, messageId, senderShipId, senderName, contentType, payload, media, sentAt, inReplyTo, meetingId, senderStatus }: ReceivedDelivery): PersonDelivery {
  const asked = askedQuestionOf({ contentType, payload });
  const replacingStep = isStepReplacementContentType(contentType) ? parsedOf(replacingStepSchema, payload) : undefined;
  return {
    deliveryId,
    messageId,
    senderShipId,
    senderName,
    contentType,
    payload,
    ...(media === undefined ? {} : { media }),
    headline: itemHeadlineOf({ contentType, payload }),
    askedQuestionId: asked?.id ?? null,
    withdrawnQuestionId: withdrawalOf({ contentType, payload })?.questionId ?? null,
    stepId: replacingStep?.step.id ?? (jobOf(contentType) === 'do' ? (parsedOf(stepIdSchema, payload) ?? null) : null),
    withdrawnStepId: replacingStep?.stepId ?? (isStepWithdrawalContentType(contentType) ? (parsedOf(withdrawnStepIdSchema, payload) ?? null) : null),
    pick: asked?.pick?.option ?? null,
    stepLink: (replacingStep === undefined ? (jobOf(contentType) === 'do' ? parsedOf(stepLinkSchema, payload) : undefined) : parsedOf(replacingStepLinkSchema, payload)) ?? null,
    sentAt: new Date(sentAt),
    inReplyTo,
    meetingId,
    senderStatus,
  };
}

/** The fleet's call for each of a participant's own mic changes (decision 0061). */
const OWN_MIC_PATHS = { request: '/ship/requestMic', withdraw: '/ship/withdrawMicRequest', release: '/ship/releaseMic' } as const satisfies Record<OwnMicChange, string>;

/** The person meeting page reads twenty contributions and twenty expected ships. */
const PERSON_MEETING_PAGE_SIZE = 20;

function meetingShipOf({ id, name }: Party): MeetingShip {
  return { shipId: id, name };
}

/** A meeting as the fleet reads it, with its times as dates; a contribution's model stays out, as the person reads no model. */
function meetingReadOf(read: MeetingOutput): MeetingRead {
  return {
    meetingId: read.meetingId,
    title: read.title,
    goal: read.goal,
    endsAt: read.endsAt,
    endAfterCalls: read.endAfterCalls,
    closedCalls: read.closedCalls,
    call: read.call,
    owner: meetingShipOf(read.owner),
    moderator: meetingShipOf(read.moderator),
    openedAt: new Date(read.openedAt),
    endedAt: read.endedAt === null ? null : new Date(read.endedAt),
    participants: read.participants.map(({ id, name, kind, status, state }) => ({ shipId: id, name, kind, status, state })),
    mic: {
      holder: read.mic.holder === null ? null : meetingShipOf(read.mic.holder),
      pattern: read.mic.pattern,
      requests: read.mic.requests.map(({ ship, requestedAt }) => ({ ship: meetingShipOf(ship), requestedAt: new Date(requestedAt) })),
    },
    contributions: {
      items: read.contributions.items.map(({ messageId, sender, contentType, payload, media, sentAt }) => ({ messageId, sender: meetingShipOf(sender), contentType, payload, ...(media === undefined ? {} : { media }), sentAt: new Date(sentAt) })),
      nextCursor: read.contributions.nextCursor,
    },
  };
}

/** The headline of an item (Bridge, CC10): a question's title, the new one's of a replacement, a step's title, an alert's or a notice's headline; none for any other message, or one whose payload does not read. */
export function itemHeadlineOf(carried: { contentType: string; payload: string }): string | null {
  const replacingStep = isStepReplacementContentType(carried.contentType) ? parsedOf(replacingStepSchema, carried.payload) : undefined;
  return askedQuestionOf(carried)?.title ?? replacingStep?.step.title ?? headlineOf(carried);
}

/** What argo's inbox reads from a message's payload, as a person's inbox does: its headline, and the question it asks or withdraws. */
export function questionPartsOf(carried: { contentType: string; payload: string }): { headline: string | null; askedQuestionId: string | null; withdrawnQuestionId: string | null } {
  const asked = askedQuestionOf(carried);
  return { headline: itemHeadlineOf(carried), askedQuestionId: asked?.id ?? null, withdrawnQuestionId: withdrawalOf(carried)?.questionId ?? null };
}

/** The question a message asks (decision 0038): a question's own, or a replacement's new one; none for any other message, or one whose payload does not read. */
function askedQuestionOf(carried: { contentType: string; payload: string }) {
  return isQuestionContentType(carried.contentType) ? parsedOf(questionSchema, carried.payload) : (withdrawalOf(carried)?.replacement ?? undefined);
}

/** The uuid of the step a step asks (Bridge, CC14). */
const stepIdSchema = stepSchema.transform(({ id }) => id);

/** The step a step withdrawal names, and the one a step replacement names (Bridge, CC14). */
const withdrawnStepIdSchema = stepWithdrawalSchema.transform(({ stepId }) => stepId);
const replacingStepSchema = stepReplacementSchema.refine(({ stepId, step }) => step.id !== stepId);

/** The link where a step is done, read as stepSchema words it there: an http or https URL; none of a step without one. */
const stepLinkSchema = z.object({ link: z.url({ protocol: /^https?$/ }) }).transform(({ link }) => link);

/** The link of the new step a step replacement asks, read as the step's own. */
const replacingStepLinkSchema = z.object({ step: z.object({ link: z.url({ protocol: /^https?$/ }) }) }).transform(({ step }) => step.link);

/** What a step's title, or an alert's or a notice's headline, is read from: nothing else of its payload is read here. */
const titledSchema = z.object({ title: z.string().min(1) }).transform(({ title }) => title);
const headedSchema = z.object({ headline: z.string().min(1) }).transform(({ headline }) => headline);

/** The headline of a step, an alert or a notice (Bridge, CC10); a question's is its title, read with the question it asks. None for any other message, or one whose payload does not read. */
function headlineOf({ contentType, payload }: { contentType: string; payload: string }): string | null {
  const job = jobOf(contentType);
  switch (job) {
    case 'decide':
      return null;
    case 'do':
      return parsedOf(titledSchema, payload) ?? null;
    case 'stay-aware':
      return parsedOf(headedSchema, payload) ?? null;
    case 'everything-else':
      return null;
  }
}

function parsedOf<T>(schema: z.ZodType<T>, payload: string): T | undefined {
  try {
    return schema.safeParse(JSON.parse(payload)).data;
  } catch {
    return undefined;
  }
}

export function createRestFleetDoor(
  fleetUrl: string,
  options: { busyWaitsMs?: readonly number[]; random?: () => number; wait?: (waitMs: number) => Promise<void> } = {},
): FleetDoor & SendReachDoor & ProxyShipDoor & StatementDoor & ProxyShipCrew & Discovery & CallSender & ReplyReceiver & SentMessages & AccountDoor & Owners & { person: PersonShipDoor; meetings: PersonMeetingDoor; meetingControls: MeetingControls; meetingCalls: MeetingCallDoor; gatewayInbox: GatewayInbox } {
  const door = { fleetUrl, busyWaitsMs: options.busyWaitsMs ?? FLEET_BUSY_WAITS_MS, random: options.random ?? Math.random, wait: options.wait ?? ((waitMs: number) => wait(waitMs)) };
  const call = <T>(request: FleetCall<T>) => callFleet(door, request);
  const done = async (crewToken: string, request: { path: string; body: unknown }) => {
    const answered = await call({ ...request, method: 'POST', crewToken, answers: z.unknown() });
    return answered.isOk ? ok(undefined) : answered;
  };
  const lookup = async (crewToken: string, shipId: ShipId) => {
    const found = await call({ path: '/ship/lookup', method: 'POST', crewToken, body: { id: shipId, includeStatement: true }, answers: lookupOutputSchema });
    return found.isOk ? ok(found.value === null ? null : { shipId: found.value.id, statement: found.value.statement ?? null }) : found;
  };
  return {
    lookup,
    startingPrompt: async ({ crewToken, accountToken, shipId }) => {
      const issued = await call({ path: '/fleet/getStartingPrompt', method: 'POST', crewToken, accountToken, body: { shipId }, answers: startingPromptOutputSchema });
      return issued.isOk ? ok({ secret: issued.value.secret }) : issued;
    },
    release: async ({ crewToken, accountToken, shipId }) => {
      const released = await call({ path: '/fleet/release', method: 'POST', crewToken, accountToken, body: { shipId }, answers: z.unknown() });
      return released.isOk ? ok(undefined) : released;
    },
    register: ({ shipId, secret }) =>
      call({ path: '/ship/register', method: 'POST', body: { shipId, secret, location: LOCATION, harness: HARNESS }, answers: z.object({ crewToken: z.string() }) }),
    whoami: (crewToken) =>
      call({
        path: '/ship/whoami',
        method: 'GET',
        crewToken,
        answers: z.object({ shipId: idSchema('ship'), fleetId: idSchema('fleet'), name: z.string(), type: z.string() }),
      }),
    sendReach: (crewToken, ships) =>
      call({ path: '/fleet/sendReach', method: 'POST', crewToken, body: ships, answers: z.object({ isReachable: z.boolean() }) }),
    ownerOf: async (crewToken, shipId) => {
      const read = await call({ path: '/fleet/ship', method: 'POST', crewToken, body: { shipId }, answers: shipDetailOutputSchema });
      return read.isOk ? ok(read.value.owner?.id ?? null) : read;
    },
    getShip: async (crewToken, { shipId, onBehalfOf }) => {
      const read = await call({ path: '/fleet/ship', method: 'POST', crewToken, onBehalfOf, body: { shipId }, answers: shipOutputSchema });
      if (!read.isOk) {
        return read;
      }
      if ('isInReadReach' in read.value) {
        return err({ code: 'FORBIDDEN', message: `${read.value.name} is outside the read reach` });
      }
      const { status, name, scopes, owner } = read.value;
      return ok({ status, name, scopes, owner: owner === null ? null : { shipId: owner.id, name: owner.name } });
    },
    // An app ship owned by the owner argo picked (decision 0045).
    commissionAppShip: async (crewToken, { name, type, owner, idempotencyKey, scopes }) => {
      const commissioned = await call({
        path: '/fleet/commission',
        method: 'POST',
        crewToken,
        body: { name, type, kind: 'app', owner, idempotencyKey, scopes },
        answers: commissionShipOutputSchema,
      });
      return commissioned.isOk ? ok({ shipId: commissioned.value.shipId, secret: commissioned.value.secret }) : commissioned;
    },
    setVerifiedFacts: async (crewToken, written) => {
      const set = await call({ path: '/fleet/setVerifiedFacts', method: 'POST', crewToken, body: written, answers: setVerifiedFactsOutputSchema });
      return set.isOk ? ok(undefined) : set;
    },
    deregister: async (crewToken) => {
      const ended = await call({ path: '/ship/deregister', method: 'POST', crewToken, body: {}, answers: z.unknown() });
      return ended.isOk ? ok(undefined) : ended;
    },
    // The whole statement, as the proxy ship's crew.
    setStatement: async (crewToken, statement) => {
      const stated = await call({ path: '/ship/setStatement', method: 'POST', crewToken, body: statement, answers: z.object({ version: z.int() }) });
      return stated.isOk ? ok(undefined) : stated;
    },
    // A proxy ship's crew calls (decision 0040), as the gateway's computer side makes them.
    receiveReply: async (crewToken, { messageId, signal }) => {
      const taken = await call({ path: '/ship/receiveReply', method: 'POST', crewToken, body: { messageId }, answers: receiveOutputSchema, signal });
      if (!taken.isOk) {
        return taken;
      }
      const [reply] = taken.value.deliveries;
      return ok(reply === undefined ? undefined : { deliveryId: reply.deliveryId, messageId: reply.messageId, contentType: reply.contentType, payload: reply.payload });
    },
    sentMessage: async (crewToken, messageId) => {
      const sent = await call({ path: '/ship/sentMessage', method: 'POST', crewToken, body: { messageId }, answers: sentMessageOutputSchema });
      if (!sent.isOk) {
        return sent;
      }
      // A message to one ship has the one delivery, on the first page.
      const [delivery] = sent.value.items;
      return delivery === undefined ? err({ code: 'UNAVAILABLE', message: 'The fleet named no delivery for the message' }) : ok({ deliveryId: delivery.id, state: delivery.state, since: new Date(delivery.since) });
    },
    pushReceive: async (crewToken, { max, signal }) => {
      const taken = await call({ path: '/ship/pushReceive', method: 'POST', crewToken, body: { max }, answers: pushReceiveOutputSchema, signal });
      return taken.isOk
        ? ok(
            taken.value.deliveries.map(({ deliveryId, messageId, senderShipId, contentType, payload, state, handOverNumber, inReplyTo }) => ({
              deliveryId,
              messageId,
              senderShipId,
              contentType,
              payload,
              state,
              handOverNumber,
              inReplyTo,
            })),
          )
        : taken;
    },
    // The gateway's own ship's deliveries: argo's ping, and whatever else reaches it.
    gatewayInbox: {
      receive: async (crewToken, { max, signal }) => {
        const taken = await call({ path: '/ship/receive', method: 'POST', crewToken, body: { max }, answers: receiveOutputSchema, signal });
        return taken.isOk ? ok(taken.value.deliveries.map(({ deliveryId, contentType, senderShipId }) => ({ deliveryId, contentType, senderShipId }))) : taken;
      },
      ack: (crewToken, deliveryId) => done(crewToken, { path: '/ship/ack', body: { deliveryId } }),
      pong: (crewToken, deliveryId) => done(crewToken, { path: '/ship/pong', body: { deliveryId } }),
    },
    // A person ship's crew calls, as the gateway makes them for the person (decision 0057).
    person: {
      lookupHeader: async (crewToken, target) => {
        const found = await call({ path: '/ship/lookup', method: 'POST', crewToken, body: target, answers: lookupOutputSchema });
        return found.isOk ? ok(found.value === null ? null : { id: found.value.id, name: found.value.name, description: found.value.description }) : found;
      },
      whoami: async (crewToken) => {
        const who = await call({ path: '/ship/whoami', method: 'GET', crewToken, answers: z.object({ name: z.string(), fleetId: idSchema('fleet'), shipId: idSchema('ship') }) });
        return who.isOk ? ok(who.value) : who;
      },
      inbox: async (crewToken, options) => {
        const counted = await call({
          path: '/ship/inbox',
          method: 'POST',
          crewToken,
          body: {},
          answers: inboxOutputSchema,
          ...(options === undefined ? {} : { signal: options.signal }),
        });
        return counted.isOk ? ok({ waiting: counted.value.waiting }) : counted;
      },
      // The gateway wakes the person for their person ship, so its lease states the gateway as its waker (interop 5.1).
      // A core before excluding drops it and answers its own held ones first again; the gateway then stops taking (aeolus-fleet #1517).
      pushReceive: async (crewToken, { max, shouldSkipHanded, excluding }) => {
        const taken = await call({
          path: '/ship/pushReceive',
          method: 'POST',
          crewToken,
          body: { max, waker: 'gateway', ...(shouldSkipHanded === undefined ? {} : { shouldSkipHanded }), ...(excluding === undefined ? {} : { excluding }) },
          answers: pushReceiveOutputSchema,
        });
        return taken.isOk ? ok(taken.value.deliveries.map((delivery) => ({ ...personDeliveryOf(delivery), handOverNumber: delivery.handOverNumber }))) : taken;
      },
      record: async (crewToken, { cursor, limit }) => {
        const page = await call({ path: '/ship/record', method: 'POST', crewToken, body: { ...(cursor === null ? {} : { cursor }), limit }, answers: recordOutputSchema });
        return page.isOk ? ok({ items: page.value.items.map((entry) => ({ ...personDeliveryOf(entry), state: entry.state, isPayloadUnreadable: entry.isPayloadUnreadable })), nextCursor: page.value.nextCursor }) : page;
      },
      exchange: (crewToken, { otherShipId, start, limit }) => {
        const from = start.kind === 'newest' ? {} : start.kind === 'around' ? { around: start.messageId } : { [start.kind]: start.cursor };
        return call({ path: '/ship/exchange', method: 'POST', crewToken, body: { otherShipId, limit, ...from }, answers: exchangeOutputSchema.transform(({ prunedUpTo, ...page }) => ({ ...page, ...(prunedUpTo === null ? {} : { prunedUpTo }) })) });
      },
      exchanges: (crewToken, { cursor, limit }) => call({ path: '/ship/exchanges', method: 'POST', crewToken, body: { ...(cursor === null ? {} : { cursor }), limit }, answers: exchangesOutputSchema }),
      ackUpTo: (crewToken, seen) => call({ path: '/ship/ackUpTo', method: 'POST', crewToken, body: seen, answers: ackUpToOutputSchema }),
      ack: (crewToken, deliveryId) => done(crewToken, { path: '/ship/ack', body: { deliveryId } }),
      delivery: async (crewToken, deliveryId) => {
        const reread = await call({ path: '/ship/delivery', method: 'POST', crewToken, body: { deliveryId }, answers: deliveryOutputSchema });
        return reread.isOk ? ok(personDeliveryOf(reread.value)) : reread;
      },
      reply: (crewToken, { to, inReplyTo, contentType, payload, idempotencyKey }) =>
        call({ crewToken, path: '/ship/send', method: 'POST', body: { selector: { kind: 'ship', shipId: to }, inReplyTo, contentType, payload, idempotencyKey }, answers: sendOutputSchema }),
      handled: (crewToken, deliveryId) => done(crewToken, { path: '/ship/handled', body: { deliveryId } }),
      handed: async (crewToken, handOver) => {
        const answered = await call({ path: '/ship/handed', method: 'POST', crewToken, body: handOver, answers: handedOutputSchema });
        return answered.isOk ? ok(answered.value.state) : answered;
      },
      lookup,
      discover: async (crewToken) => {
        const found = await call({ path: '/ship/discover', method: 'GET', crewToken, answers: discoverOutputSchema });
        return found.isOk ? ok({ ships: found.value.ships.map(({ id, name, type, kind, statement }) => ({ id, name, type, kind, statement })), types: found.value.types }) : found;
      },
      send: (crewToken, { to, callId, contentType, payload, media, idempotencyKey }) =>
        call({ path: '/ship/send', method: 'POST', crewToken, body: { selector: to, ...(callId === undefined ? {} : { callId }), contentType, payload, media, idempotencyKey }, answers: sendOutputSchema }),
    },
    meetingCalls: {
      openCall: (crewToken, input) => call({ path: '/ship/openCall', method: 'POST', crewToken, body: input, answers: openCallOutputSchema }),
      ackMeetingUpTo: (crewToken, input) => call({ path: '/ship/ackMeetingUpTo', method: 'POST', crewToken, body: input, answers: ackMeetingUpToOutputSchema }),
    },
    meetingControls: {
      list: (crewToken, input) => call({ path: '/ship/meetings', method: 'POST', crewToken, body: input, answers: meetingsOutputSchema }),
      change: (crewToken, command) => command.call === 'openMeeting'
        ? call({ path: '/ship/openMeeting', method: 'POST', crewToken, body: command.input, answers: openMeetingOutputSchema })
        : call({ path: `/ship/${command.call}`, method: 'POST', crewToken, body: command.input, answers: meetingChangedOutputSchema }),
    },
    // The meeting calls a person ship's crew makes for the person (decision 0061, M19).
    meetings: {
      meeting: async (crewToken, asked) => {
        const read = await call({ path: '/ship/meeting', method: 'POST', crewToken, body: { ...asked, limit: PERSON_MEETING_PAGE_SIZE, progressLimit: PERSON_MEETING_PAGE_SIZE }, answers: meetingOutputSchema });
        return read.isOk ? ok(meetingReadOf(read.value)) : read;
      },
      changeMic: async (crewToken, { meetingId, change, payload, contentType }) => {
        if (change === 'request') {
          const result = await call({ path: OWN_MIC_PATHS.request, method: 'POST', crewToken, body: { meetingId, ...(payload === undefined ? {} : { payload }), ...(contentType === undefined ? {} : { contentType }) }, answers: requestMicOutputSchema });
          if (!result.isOk) return result;
          const caller = result.value.caller;
          if (caller.kind === 'said' && payload === undefined) throw new Error('The fleet answered said to a mic request without words');
          return ok(caller.kind === 'said' ? caller : caller.kind === 'holding' ? { kind: 'holding' } : { kind: 'requested', place: caller.place });
        }
        const result = await done(crewToken, { path: OWN_MIC_PATHS[change], body: { meetingId } });
        return result.isOk ? ok({ kind: 'none' }) : result;
      },
    },
    handed: async (crewToken, handOver) => {
      const answered = await call({ path: '/ship/handed', method: 'POST', crewToken, body: handOver, answers: handedOutputSchema });
      return answered.isOk ? ok(answered.value.state) : answered;
    },
    putMedia: async (crewToken, { data, encoding, contentType, name, idempotencyKey }) => {
      const bytes = Uint8Array.from(Buffer.from(data, encoding));
      const put = await call({ path: '/ship/putMedia', method: 'POST', crewToken, file: { bytes, contentType, name, idempotencyKey }, answers: putMediaOutputSchema });
      return put.isOk ? ok(put.value.mediaId) : put;
    },
    reply: async (crewToken, { to, inReplyTo, contentType, payload, idempotencyKey, media }) => {
      const sent = await call({
        path: '/ship/send',
        method: 'POST',
        crewToken,
        body: { selector: { kind: 'ship', shipId: to }, inReplyTo, contentType, payload, idempotencyKey, media },
        answers: sendOutputSchema,
      });
      return sent.isOk ? ok(undefined) : sent;
    },
    ack: (crewToken, deliveryId) => done(crewToken, { path: '/ship/ack', body: { deliveryId } }),
    handled: (crewToken, deliveryId) => done(crewToken, { path: '/ship/handled', body: { deliveryId } }),
    notHandled: (crewToken, report) => done(crewToken, { path: '/ship/notHandled', body: report }),
    send: async (crewToken, { to, contentType, payload, idempotencyKey, inReplyTo }) =>
      call({ path: '/ship/send', method: 'POST', crewToken, body: { selector: { kind: 'ship', shipId: to }, contentType, payload, idempotencyKey, ...(inReplyTo === undefined ? {} : { inReplyTo }) }, answers: sendOutputSchema }),
    discover: async (crewToken) => {
      const found = await call({ path: '/ship/discover', method: 'GET', crewToken, answers: discoverOutputSchema });
      return found.isOk ? ok(found.value.ships.map(({ id, kind, statement }) => ({ shipId: id, kind, statement }))) : found;
    },
    listScopes: async (crewToken) => {
      const listed = await call({ path: '/fleet/scopes', method: 'GET', crewToken, answers: scopesOutputSchema });
      return listed.isOk ? ok(listed.value.flatMap((namespace) => namespace.scopes.map(({ scope, description }) => ({ scope, description })))) : listed;
    },
    declareScopes: async (crewToken, declaration) => {
      const declared = await call({ path: '/fleet/declareScopes', method: 'POST', crewToken, body: declaration, answers: z.unknown() });
      return declared.isOk ? ok(undefined) : declared;
    },
  };
}
