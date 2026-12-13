import { createServer, type Server } from 'node:http';

import { PAYLOAD_MAX_BYTES, type FleetId, type ShipId } from '@aeolus-fleet/common';
import { TRPCError } from '@trpc/server';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { createRestFleetDoor } from '../fleet/rest-fleet-door.js';
import { createCrewPersonShip } from '../../core/people/crew-person-ship.js';
import { memoryPersonCrews } from '../../../test/support/people-fakes.js';
import { createEndSignIns } from '../../core/sign-in/end-sign-ins.js';
import { createStopSlackLink } from '../../core/slack/stop-slack-link.js';
import { memoryAccountGrants } from '../../../test/support/sign-in-fakes.js';
import { memoryIssuedTokens } from '../../../test/support/oauth-fakes.js';
import { memoryArgoAccounts } from '../../../test/support/argo-inbox-fakes.js';
import { ACCOUNT_URL, CHARLOTTE, CHARLOTTE_ACCOUNT_TOKEN, CHARLOTTE_SIGN_IN, CONSOLE_URL, fakeSharedSignIn, GATEWAY_URL } from '../../../test/support/account-sign-in-fakes.js';
import { FLEET_ID, memoryConnectionStore, OTHER_FLEET_ID } from '../../../test/support/fleet-fakes.js';
import { fakeCallSender } from '../../../test/support/mcp-in-fakes.js';
import { HEADS_MEETING_ID, aMeetingRead } from '../../../test/support/meeting-fakes.js';
import { createAccountInView } from '../../core/account-sign-in/account-in-view.js';
import { createAccountOfSignIn } from '../../core/account-sign-in/account-of-sign-in.js';
import type { PersonCaller } from '../../core/people/person-crew.js';
import type { MarkTool } from '../../core/mcp-out/mark-tool.js';
import type { SwitchTools } from '../../core/parties/switch-tools.js';
import type { SetScopeRequirements } from '../../core/parties/set-scope-requirements.js';
import type { AddA2aAgent } from '../../core/parties/add-a2a-agent.js';
import type { MarkA2aAgent } from '../../core/a2a-out/mark-a2a-agent.js';
import type { AddClientParty } from '../../core/parties/add-client-party.js';
import type { ApproveParty } from '../../core/parties/approve-party.js';
import type { SetOutsideParties } from '../../core/outside-parties/set-outside-parties.js';
import type { DecideRequest } from '../../core/requests/decide-request.js';
import type { PendingRequest } from '../../core/requests/ports.js';
import { err, ok } from '../../core/shared/result.js';
import { createFocusPage } from '../../core/people/focus-page.js';
import { memoryFocusedPages, memoryRoutes } from '../../../test/support/people-fakes.js';
import { createChangeHub, type ChangeHub } from '../http/live.js';
import { aSlackApp, aSlackLink, fakeProxyShipKinds, fakeShipNames, fakeSlackShips, fakeSlackSignIn, fakeSlackTooling, memorySlackApps, memorySlackLinks, memorySlackLinkSteps, memorySlackWorkspaces, plainInstallStates, plainLinkStates, SLACK_ADDRESSES } from '../../../test/support/slack-fakes.js';
import type { CredentialOf } from '../../core/actors/credential-of.js';
import { createExposeShip } from '../../core/slack/expose-ship.js';
import { createListExposable } from '../../core/slack/list-exposable.js';
import { createRemoveBot } from '../../core/slack/remove-bot.js';
import { createConnectSlack } from '../../core/slack/connect-slack.js';
import { createDisconnectSlack } from '../../core/slack/disconnect-slack.js';
import { createReadSlack } from '../../core/slack/read-slack.js';
import { createAskToLinkSlack } from '../../core/slack/ask-to-link-slack.js';
import { routingDefaultsOf } from '../../core/people/routing.js';
import { createReadSlackDroppedOut } from '../../core/slack/read-slack-dropped-out.js';
import { createReadSlackLink } from '../../core/slack/read-slack-link.js';
import { createStartLink } from '../../core/slack/start-link.js';
import { createUnlinkSlack } from '../../core/slack/unlink-slack.js';
import { createStartInstall } from '../../core/slack/start-install.js';
import { createTakeAccessToken } from '../../core/slack/take-access-token.js';
import { gatewayRouter, type Context } from './router.js';

/** The grant a person called by from an MCP client, or the account token their shared sign-in was exchanged for. */
function grantOf(caller: PersonCaller): string {
  return 'grantId' in caller ? caller.grantId : caller.signedIn.accountToken;
}

/** Bridge's argo section as the gateway answers it for an account allowed as argo. */
const QUIET_SINCE = new Date('2026-11-06T21:00:00.000Z');
const QUIET_UNTIL = new Date('2026-11-07T06:05:00.000Z');
const QUIET_SHIP_ID = 'shp_01m3tb1zgr5h2ffee12xnch8w1';
const ARGO_SECTION = { count: 1, items: [{ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9001' as const, title: 'thomas-mac is low on disk: 4% free', from: 'trierarch', sentAt: '2026-11-01T09:01:00.000Z', kind: 'report' as const, look: 'alert' as const, isNew: true, stale: null, consoleUrl: 'https://fleet.example/inbox?message=dlv_01m3tbfspe96yf1rnr4ank9001' }], done: null };

const FLEET: FleetId = 'flt_01m3tb1zgr5h2ffee12xnch8sv';
const OWNER = 'shp_01m3tbfspe96yf1rnr4ank9wnr';
const FOCUSED_AT = new Date('2026-10-23T10:00:00.000Z');
/** The gateway's public push key, which a browser subscribes with. */
const WEB_PUSH_KEY = 'BGatewayPublicKey';
const ARGO_COOKIE = 'aeolus_session=argo';
const VIEWER_COOKIE = 'aeolus_session=viewer';
/** A person signed in to the gateway's pages, and one whose account token no longer works. */
const PERSON_COOKIE = 'aeolus_account_session=charlotte';
const SIGNED_OUT_COOKIE = 'aeolus_account_session=ended';
/** An account signed in to the console as itself (decision 0053): no account token or person ship the gateway holds. */
const ACCOUNT_CONSOLE_COOKIE = 'aeolus_session=charlotte';
const PERSON_TOKEN = 'account-token-1';
const SHARED_ACCOUNT_TOKEN = 'account-token-shared';
const MANAGER: ShipId = 'shp_01m3tbfspe96yf1rnr4ank9mgr';
/** A ship's own crew tokens: one holding fleet:manage, one only reading. */
const MANAGER_CREW = 'aeolus_ct_v1_manager';
const READER_CREW = 'aeolus_ct_v1_reader';
/** A ship's own crew token holding gateway:approve. */
const APPROVER_CREW = 'aeolus_ct_v1_approver';
/** A ship's own crew token holding fleet:manage and gateway:approve, so it adds a server with its tools switched. */
const MANAGING_APPROVER_CREW = 'aeolus_ct_v1_managing_approver';
const REQUEST_ID = 'req_01m5c7hmbt9f1vrkwb37az0001';
const CURSOR_CLIENT = 'https://cursor.example.com/client.json';
const DELIVERY = 'dlv_01m3tbfspe96yf1rnr4ank9dlv';
/** A delivery id as the fleet writes one, for the queries that check it. */
const READ_DELIVERY = 'dlv_01m3tbfspe96yf1rnr4ank0001';
/** A ship and a message of the person ship's exchange with it, as the fleet writes their ids. */
const EXCHANGE_SHIP = 'shp_01m3tbfspe96yf1rnr4ank9trk';
const EXCHANGE_MESSAGE = 'msg_01m3tbfspe96yf1rnr4ank0002';
const QUESTION_ID = '9b2f6c1e-4a7d-4e0b-8c3f-2d5a6b7c8d9e';
const DECIDED = 'req_01m5c7hmbt9f1vrkwb37az0002';
const ORDERBOT_REQUEST: PendingRequest = {
  fleetId: 'flt_01m3tb1zgr5h2ffee12xnch8sv',
  requestId: REQUEST_ID,
  subject: { kind: 'client', clientId: 'https://orderbot.example.com/client.json', clientName: 'Orderbot' },
  requesters: [{ accountId: 'acc-charlotte', personShipId: 'shp_01m3tbfspe96yf1rnr4ank9wnr' }],
  askedAt: new Date('2026-10-20T09:00:00.000Z'),
  expiresAt: new Date('2026-10-27T09:00:00.000Z'),
  state: 'pending',
  decidedBy: null,
  decidedAt: null,
};

/** A context with only what the parties procedures read; every approval it is asked for is recorded. */
/** Your fleet as the fleet answers Charlotte's account: one agent at work. */
const YOUR_FLEET = {
  shipCount: 1,
  counts: { alert: 0, awaitingCrew: 0, blocked: 0, working: 1, idle: 0 },
  groups: [{ group: 'agents' as const, tiles: [{ shipId: 'shp_01m3tbfspe96yf1rnr4ank9rev' as const, name: 'reviewer', state: 'working' as const, note: 'reviewing #165', lastActivityAt: '2026-11-01T12:00:00.000Z' }] }],
};

function aContext(cookie: string | undefined, crewToken?: string): {
  context: Context;
  approvals: Parameters<ApproveParty>[0][];
  additions: Parameters<AddClientParty>[0][];
  marks: Parameters<MarkTool>[0][];
  toolSwitches: Parameters<SwitchTools>[0][];
  requirementChanges: Parameters<SetScopeRequirements>[0][];
  agentAdditions: Parameters<AddA2aAgent>[0][];
  agentMarks: Parameters<MarkA2aAgent>[0][];
  decisions: Parameters<DecideRequest>[0][];
  switched: Parameters<SetOutsideParties>[0][];
  answers: Record<string, string>[];
  changes: ChangeHub;
  focused: ReturnType<typeof memoryFocusedPages>;
  slack: { tooling: ReturnType<typeof fakeSlackTooling>; workspaces: ReturnType<typeof memorySlackWorkspaces>; apps: ReturnType<typeof memorySlackApps>; links: ReturnType<typeof memorySlackLinks> };
} {
  const focused = memoryFocusedPages();
  const approvals: Parameters<ApproveParty>[0][] = [];
  const additions: Parameters<AddClientParty>[0][] = [];
  const switched: Parameters<SetOutsideParties>[0][] = [];
  const decisions: Parameters<DecideRequest>[0][] = [];
  const marks: Parameters<MarkTool>[0][] = [];
  const toolSwitches: Parameters<SwitchTools>[0][] = [];
  const requirementChanges: Parameters<SetScopeRequirements>[0][] = [];
  const agentAdditions: Parameters<AddA2aAgent>[0][] = [];
  const agentMarks: Parameters<MarkA2aAgent>[0][] = [];
  const answers: Record<string, string>[] = [];
  const unused = () => Promise.reject(new Error('not used by the parties procedures'));
  const changes = createChangeHub();
  const slackTooling = fakeSlackTooling({ now: () => SLACK_NOW });
  const slackWorkspaces = memorySlackWorkspaces();
  const slackApps = memorySlackApps();
  const slackLinks = memorySlackLinks();
  const context: Context = {
    cookie,
    crewToken,
    authenticateActor: (sent) => {
      if (sent.crewToken !== undefined) {
        const scopes = { [MANAGER_CREW]: ['fleet:read', 'fleet:manage'], [APPROVER_CREW]: ['fleet:read', 'gateway:approve'], [MANAGING_APPROVER_CREW]: ['fleet:read', 'fleet:manage', 'gateway:approve'] }[sent.crewToken] ?? ['fleet:read'];
        return Promise.resolve(ok({ fleetId: FLEET, kind: 'ship' as const, shipId: MANAGER, scopes }));
      }
      if (sent.signIn === CHARLOTTE_SIGN_IN && sent.fleetId === FLEET) {
        return Promise.resolve(ok({ fleetId: FLEET, kind: 'account' as const, accountId: 'acc-charlotte', personShipId: OWNER, accountToken: SHARED_ACCOUNT_TOKEN, scopes: ['fleet:read'] }));
      }
      if (sent.cookie === ACCOUNT_CONSOLE_COOKIE) {
        return Promise.resolve(ok({ fleetId: FLEET, kind: 'account' as const, accountId: 'acc-charlotte', personShipId: null, accountToken: null, scopes: ['fleet:read'] }));
      }
      if (sent.cookie === PERSON_COOKIE || sent.cookie === SIGNED_OUT_COOKIE) {
        return Promise.resolve(ok({ fleetId: FLEET, kind: 'account' as const, accountId: 'acc-charlotte', personShipId: OWNER, accountToken: sent.cookie === PERSON_COOKIE ? PERSON_TOKEN : 'account-token-ended', scopes: ['fleet:read'] }));
      }
      return Promise.resolve(ok(sent.cookie === ARGO_COOKIE ? { fleetId: FLEET, kind: 'operator' as const, scopes: ['fleet:read', 'fleet:manage'] } : { fleetId: FLEET, kind: 'viewer' as const, scopes: ['fleet:read'] }));
    },
    person: {
      readInbox: (caller) =>
        Promise.resolve(
          [PERSON_TOKEN, SHARED_ACCOUNT_TOKEN].includes(grantOf(caller))
            ? ok({ waiting: 1, deliveries: [{ deliveryId: DELIVERY, from: 'prd-writer', fromShipId: 'shp_01m3tbfspe96yf1rnr4ank0prd' as const, title: 'Publish the PRD draft to Linear?', sentAt: '2026-10-20T09:00:00.000Z', job: 'decide' as const, pick: null }], opened: [] })
            : err({ kind: 'SIGNED_OUT' as const, message: 'Your sign-in ended: sign in again' }),
        ),
      readWaitingCount: (caller) => Promise.resolve(grantOf(caller) === PERSON_TOKEN ? ok({ count: 4 }) : err({ kind: 'SIGNED_OUT' as const, message: 'Your sign-in ended: sign in again' })),
      readBridgeHome: (caller) =>
        Promise.resolve(
          grantOf(caller) === PERSON_TOKEN
            ? ok({ waiting: { count: 1, items: [{ deliveryId: DELIVERY, from: 'prd-writer', fromShipId: 'shp_01m3tbfspe96yf1rnr4ank0prd' as const, title: 'Publish the PRD draft to Linear?', sentAt: '2026-10-20T09:00:00.000Z', job: 'decide' as const, isAlert: false, state: 'new' as const, seenIn: null, stale: null, inBasket: null, places: ['chat' as const], actInPlace: { kind: 'putPick' as const, option: 1 } }] }, stayAware: [], messages: [] })
            : err({ kind: 'SIGNED_OUT' as const, message: 'Your sign-in ended: sign in again' }),
        ),
      readRecord: ({ cursor }) =>
        Promise.resolve(
          ok({
            items: [{ deliveryId: DELIVERY, from: 'watch', fromShipId: 'shp_01m3tbfspe96yf1rnr4ank0wch' as const, title: 'builder-gateway: no report change for 2 h', sentAt: '2026-10-20T09:00:00.000Z', job: 'stay-aware' as const, isAlert: true, state: 'done' as const, places: [], contentType: 'application/vnd.aeolus.alert+json', payload: '{}', outcome: { place: 'bridge' as const, kind: 'seen' as const, option: null, optionLabel: null, note: null, seen: { place: 'bridge' as const, at: '2026-10-20T09:05:00.000Z' }, replacementTitle: null, at: '2026-10-20T09:05:00.000Z' } }],
            nextCursor: cursor,
          }),
        ),
      openDelivery: ({ caller, deliveryId }) =>
        Promise.resolve(
          deliveryId === DELIVERY && [PERSON_TOKEN, SHARED_ACCOUNT_TOKEN].includes(grantOf(caller))
            ? ok({ deliveryId: DELIVERY, from: 'prd-writer', fromShipId: 'shp_01m3tbfspe96yf1rnr4ank0prd' as const, title: 'Publish the PRD draft to Linear?', sentAt: '2026-10-20T09:00:00.000Z', contentType: 'text/plain', payload: 'Publish it?', meetingId: null, said: null, stale: null })
            : err({ kind: 'NO_SUCH_DELIVERY' as const, message: `No delivery ${deliveryId} waits for you: read your inbox again` }),
        ),
      readItem: ({ caller, deliveryId }) =>
        Promise.resolve(
          deliveryId === READ_DELIVERY && [PERSON_TOKEN, SHARED_ACCOUNT_TOKEN].includes(grantOf(caller))
            ? ok({ deliveryId: READ_DELIVERY, from: 'prd-writer', fromShipId: 'shp_01m3tbfspe96yf1rnr4ank0prd' as const, title: 'Publish the PRD draft to Linear?', sentAt: '2026-10-20T09:00:00.000Z', contentType: 'text/plain', payload: 'Publish it?', meetingId: null, said: null, stale: null, messageId: 'msg_01m3tbfspe96yf1rnr4ank0001' as const, places: ['chat' as const], inBasket: null })
            : err({ kind: 'NO_SUCH_DELIVERY' as const, message: `No delivery ${deliveryId} is yours: read your inbox again` }),
        ),
      readExchange: ({ caller, otherShipId, start }) =>
        Promise.resolve(
          otherShipId === EXCHANGE_SHIP && [PERSON_TOKEN, SHARED_ACCOUNT_TOKEN].includes(grantOf(caller))
            ? ok({ items: [], olderCursor: start.kind === 'before' ? null : DELIVERY, newerCursor: null })
            : err({ kind: 'NO_SUCH_SHIP' as const, message: `No ship ${otherShipId} is in this fleet` }),
        ),
      readExchanges: ({ caller, cursor }) => Promise.resolve(grantOf(caller) === PERSON_TOKEN ? ok({ items: [], nextCursor: cursor }) : err({ kind: 'NOT_A_PERSON' as const, message: 'You have no person ship' })),
      markSeen: ({ messageId }) => Promise.resolve(messageId === EXCHANGE_MESSAGE ? ok({ acknowledged: 2 }) : err({ kind: 'NO_SUCH_MESSAGE' as const, message: `No message ${messageId} is in this exchange` })),
      answerDelivery: (input) => {
        answers.push({ grantId: grantOf(input.caller), deliveryId: input.deliveryId, contentType: input.contentType, payload: input.payload });
        return Promise.resolve(ok({ deliveryId: DELIVERY, isHandled: true as const }));
      },
      doneDelivery: (input) => {
        const { outcome, note } = input;
        answers.push({ grantId: grantOf(input.caller), deliveryId: input.deliveryId, ...(outcome === undefined ? {} : { outcome }), ...(note === undefined ? {} : { note }) });
        return Promise.resolve(ok({ deliveryId: DELIVERY, isHandled: true as const }));
      },
      readBasket: () =>
        Promise.resolve(
          ok({
            count: 1,
            toSend: 1,
            entries: [{ questionId: QUESTION_ID, deliveryId: DELIVERY, from: 'prd-writer', title: 'Publish the PRD draft to Linear?', sentAt: '2026-10-20T09:00:00.000Z', option: 2, optionLabel: 'Publish it', note: null, standing: { kind: 'waiting' as const } }],
          }),
        ),
      countBasket: () => Promise.resolve(ok({ count: 1 })),
      putInBasket: (input) => {
        if (input.deliveryId !== DELIVERY) {
          return Promise.resolve(err({ kind: 'NOT_A_QUESTION' as const, message: 'Only an answer to a question goes in the basket' }));
        }
        answers.push({ grantId: grantOf(input.caller), deliveryId: input.deliveryId, option: String(input.option), optionLabel: String(input.optionLabel), note: input.note });
        return Promise.resolve(ok({ questionId: QUESTION_ID, option: input.option, note: input.note === '' ? null : input.note }));
      },
      removeFromBasket: ({ questionId }) =>
        Promise.resolve(
          questionId === QUESTION_ID ? err({ kind: 'CONFLICT' as const, message: 'This answer is being sent' }) : err({ kind: 'NOT_IN_BASKET' as const, message: 'That answer is not in your basket' }),
        ),
      sendBasket: (caller) => {
        answers.push({ grantId: grantOf(caller), sent: 'basket' });
        return Promise.resolve(ok({ sending: 1, skipped: [] }));
      },
      readWakeChannels: (caller) =>
        Promise.resolve(
          ok({
            email: { isOffered: grantOf(caller) === PERSON_TOKEN },
            webPush: {
              publicKey: WEB_PUSH_KEY,
              browsers: answers.flatMap(({ webPushOn, browser }) => (webPushOn === undefined || browser === undefined ? [] : [{ endpoint: webPushOn, browser, addedAt: FOCUSED_AT, isGone: false }])),
            },
          }),
        ),
      turnOnWebPush: ({ caller, fleetName, endpoint, browser, replacedEndpoint }) => {
        if (!endpoint.startsWith('https://')) {
          return Promise.resolve(err({ kind: 'INVALID_SUBSCRIPTION' as const, message: "The push service's endpoint must be an https URL of at most 2048 characters" }));
        }
        answers.push({ grantId: grantOf(caller), webPushOn: endpoint, browser, fleetName, ...(replacedEndpoint === undefined ? {} : { replacedEndpoint }) });
        return Promise.resolve(ok(undefined));
      },
      turnOffWebPush: ({ caller, endpoint }) => {
        answers.push({ grantId: grantOf(caller), webPushOff: endpoint });
        return Promise.resolve(ok(undefined));
      },
      readChats: (caller) => Promise.resolve(ok({ names: grantOf(caller) === PERSON_TOKEN ? ['claude.ai'] : [] })),
      readRouting: (caller) =>
        Promise.resolve(
          ok({
            offered: { slack: true, chat: true, 'web-push': true, email: false },
            jobs: [{ job: 'decide' as const, places: { slack: answers.some(({ route }) => route === 'decide:slack:on') && grantOf(caller) === PERSON_TOKEN, chat: true, 'web-push': false, email: false } }],
          }),
        ),
      turnRoute: ({ caller, job, place, isOn }) => {
        if (isOn && place === 'email') {
          return Promise.resolve(err({ kind: 'CHANNEL_NOT_OFFERED' as const, message: 'This gateway sends no email' }));
        }
        answers.push({ grantId: grantOf(caller), route: `${job}:${place}:${isOn ? 'on' : 'off'}` });
        return Promise.resolve(ok(undefined));
      },
      readQuietHours: () => Promise.resolve(ok({ isOn: true, window: { fromMinute: 22 * 60, toMinute: 7 * 60 + 5, timeZone: 'Europe/Brussels' }, quietNow: { since: QUIET_SINCE, until: QUIET_UNTIL, arrived: 3 } })),
      setQuietHours: ({ caller, isOn, fromMinute, toMinute, timeZone }) => {
        answers.push({ grantId: grantOf(caller), quietHours: `${isOn ? 'on' : 'off'} ${String(fromMinute)}-${String(toMinute)} ${timeZone}` });
        return Promise.resolve(ok(undefined));
      },
      readWaitingAmong: ({ shipIds }) => Promise.resolve(ok(shipIds.includes(QUIET_SHIP_ID) ? [{ shipId: QUIET_SHIP_ID, count: 2 }] : [])),
      readQuietShips: () => Promise.resolve(ok({ ships: [{ shipId: QUIET_SHIP_ID, name: 'watcher', since: QUIET_SINCE }], nextCursor: null })),
      readQuietAmong: ({ shipIds }) => Promise.resolve(ok(shipIds.includes(QUIET_SHIP_ID) ? [{ shipId: QUIET_SHIP_ID, name: 'watcher', since: QUIET_SINCE }] : [])),
      turnShipQuiet: ({ caller, shipId, name, isQuiet }) => {
        answers.push({ grantId: grantOf(caller), quietShip: `${shipId} ${name} ${isQuiet ? 'quiet' : 'woken again'}` });
        return Promise.resolve(ok(undefined));
      },
      // Seen again only once the page lets go, as the test reads what it held meanwhile.
      focusPage: createFocusPage({
        focused,
        clock: { now: () => FOCUSED_AT },
        seenEveryMs: 20_000,
        sleep: (_ms, signal) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              resolve();
            }, { once: true });
          }),
      }),
      controlMeetings: { list: () => Promise.resolve(ok({ items: [], nextCursor: null })), change: () => Promise.resolve(ok({})) },
      readUnseenMeetings: () => Promise.resolve(ok([{ meetingId: HEADS_MEETING_ID, count: 2 }])),
      readUnseenContributions: ({ meetingIds }) => Promise.resolve(ok(meetingIds.map((meetingId) => ({ meetingId, count: 2 })))),
      readMeeting: ({ meetingId }) =>
        Promise.resolve(
          meetingId === HEADS_MEETING_ID
            ? ok({ meeting: aMeetingRead(), mic: { kind: 'requested' as const, place: 1 } })
            : err({ kind: 'NO_SUCH_MEETING' as const, message: `The fleet did not read the meeting to you: Meeting ${meetingId} does not exist` }),
        ),
      lookupShip: () => Promise.resolve(ok(null)),
      readSendTo: (caller) => Promise.resolve(grantOf(caller) === PERSON_TOKEN ? ok({ sentAs: 'charlotte', shipSummaries: {}, ships: ['builder-core', 'tracker'], shipIds: { 'builder-core': 'shp_01m3tbfspe96yf1rnr4ank9trk', tracker: 'shp_01m3tbfspe96yf1rnr4ank9h1a' } }) : err({ kind: 'SIGNED_OUT' as const, message: 'Your sign-in ended: sign in again' })),
      sendMessage: (input) => {
        answers.push({ grantId: grantOf(input.caller), to: JSON.stringify(input.to), contentType: input.contentType, payload: input.payload, idempotencyKey: input.idempotencyKey ?? '' });
        return Promise.resolve(ok({ messageId: 'msg_01m5qa5j85mgd4z61d9c2k0009' as const }));
      },
      changeOwnMic: (input) => {
        if (input.change === 'release') {
          return Promise.resolve(err({ kind: 'MIC_REFUSED' as const, message: 'The fleet did not change the mic: You do not hold the mic' }));
        }
        answers.push({ grantId: grantOf(input.caller), meetingId: input.meetingId, change: input.change });
        return Promise.resolve(ok({ kind: 'none' as const }));
      },
    },
    changes,
    isServed: () => Promise.resolve(true),
    heldConnection: unused,
    installationTokenSent: undefined,
    installation: { mode: 'open', token: undefined },
    installationConnect: unused,
    setFleetEnabled: unused,
    readFleet: unused,
    deleteFleet: unused,
    endSignIns: unused,
    stopSlackLink: unused,
    endAccountGrants: unused,
    readConnection: unused,
    connect: unused,
    approveParty: (input) => {
      approvals.push(input);
      return Promise.resolve(ok({ name: input.name, kind: 'mcpServer' as const, url: input.url, credentialKind: input.credential.kind, ownerShipId: input.ownerShipId, concurrencyLimit: input.concurrencyLimit, signInScopes: null, state: 'crewed' as const, proxyShipId: null }));
    },
    addSignInServer: unused,
    readSignIn: unused,
    changeSignInScopes: unused,
    partySignIn: { redirectUri: 'https://gateway.example/outside-parties/sign-in/done', start: unused, readOwn: unused, removeOwn: unused, list: unused, remove: unused },
    crewParty: ({ name }) =>
      Promise.resolve(
        name === 'agentcore'
          ? ok({ party: { name, kind: 'mcpClient' as const, clientId: 'client-agentcore', state: 'crewed' as const, proxyShipId: null }, clientSecret: 'new-client-secret' })
          : err({ kind: 'NOT_AWAITING_CREW' as const, message: `The proxy ship of ${name} does not await crew` }),
      ),
    addClientParty: (input) => {
      additions.push(input);
      if (!input.actor.scopes.includes('gateway:approve')) {
        return Promise.resolve(err({ kind: 'NOT_AN_APPROVER' as const, message: 'Adding a client party needs gateway:approve' }));
      }
      return Promise.resolve(ok({ party: { name: input.name, kind: 'mcpClient' as const, clientId: 'client-agentcore', state: 'crewed' as const, proxyShipId: null }, clientId: 'client-agentcore', clientSecret: 'client-secret' }));
    },
    listParties: () => Promise.resolve([]),
    listOwnerChoices: () => Promise.resolve(ok([])),
    readYourFleet: () => Promise.resolve(ok(YOUR_FLEET)),
    readFleetAlertCount: () => Promise.resolve(ok(2)),
    readFleetRetention: () => Promise.resolve(ok({ days: 90, keptFrom: '2026-08-10T00:00:00.000Z' })),
    readArgoSection: ({ accountId }) => Promise.resolve(accountId === 'acc-charlotte' ? ARGO_SECTION : null),
    readArgoInboxNotice: ({ accountId }) => Promise.resolve(accountId === 'acc-charlotte' ? { kind: 'notLetRead' as const, gatewayShip: { shipId: MANAGER, name: 'gateway' } } : { kind: 'none' as const }),
    retireParty: unused,
    changePartyOwner: unused,
    changePartyScopes: unused,
    readParty: unused,
    readAuthorization: (request) =>
      Promise.resolve(
        request.client_id === CURSOR_CLIENT
          ? ok({ clientId: CURSOR_CLIENT, clientName: 'Cursor', clientFleetId: null, redirectUri: 'http://127.0.0.1:7777/callback', codeChallenge: 'challenge', resource: 'https://gateway.example.com/mcp', scope: null, state: 'state-1' })
          : err({ kind: 'invalidClient' as const, message: 'No client client-unknown is known' }),
      ),
    watchWaiting: ({ waiting, browserSecret }) =>
      Promise.resolve(
        waiting === 'waiting-1' && browserSecret === 'secret-1'
          ? ok({ fleetId: FLEET_ID, clientName: 'Cursor', isWaiting: true, expiresAt: new Date('2026-10-28T09:00:00.000Z') })
          : waiting === 'waiting-1'
            ? err({ kind: 'otherBrowser' as const })
            : ok({ fleetId: FLEET_ID, clientName: 'Cursor', isWaiting: false, expiresAt: new Date('2026-10-28T09:00:00.000Z') }),
      ),
    registerClient: (input) => Promise.resolve(input.redirectUris.length === 0 ? err({ kind: 'INVALID_REDIRECT_URIS' as const, message: 'A client registers 1 to 10 redirect URIs' }) : ok({ clientId: 'client-1', clientSecret: input.isConfidential ? 's' : null })),
    checkServer: ({ url }) =>
      Promise.resolve(url === 'https://down.example.com/mcp' ? err({ kind: 'SERVER_UNREACHABLE' as const, message: 'The MCP server could not be listed: connect ECONNREFUSED' }) : ok({ tools: [{ name: 'list_issues', description: 'List issues', isReadOnly: true }] })),
    addA2aClient: ({ actor, name }) =>
      Promise.resolve(
        actor.scopes.includes('gateway:approve')
          ? ok({ party: { name, kind: 'a2aClient' as const, state: 'crewed' as const, proxyShipId: null }, bearer: 'bearer-1' })
          : err({ kind: 'NOT_AN_APPROVER' as const, message: 'Adding an outside A2A client needs gateway:approve' }),
      ),
    addA2aAgent: (input) => {
      agentAdditions.push(input);
      if (!input.actor.scopes.includes('gateway:approve')) {
        return Promise.resolve(err({ kind: 'NOT_AN_APPROVER' as const, message: 'Adding an outside A2A agent needs gateway:approve' }));
      }
      if (input.cardUrl.includes('down')) {
        return Promise.resolve(err({ kind: 'CARD_UNREACHABLE' as const, message: "The card of quotes could not be read: connection refused" }));
      }
      if (input.cardUrl.includes('broken')) {
        return Promise.resolve(err({ kind: 'CARD_INVALID' as const, message: 'The card has no skill to state' }));
      }
      return Promise.resolve(ok({ name: input.name, kind: 'a2aAgent' as const, cardUrl: input.cardUrl, credentialKind: input.credential.kind, concurrencyLimit: input.concurrencyLimit, isRepeatable: true, state: 'crewed' as const, proxyShipId: null }));
    },
    markA2aAgent: (input) => {
      agentMarks.push(input);
      if (!input.actor.scopes.includes('gateway:approve')) {
        return Promise.resolve(err({ kind: 'NOT_AN_APPROVER' as const, message: 'Marking an outside A2A agent needs gateway:approve' }));
      }
      return Promise.resolve(input.name === 'quotes' ? ok({ isRepeatable: input.isRepeatable, statementRefusal: null }) : err({ kind: 'NO_SUCH_PARTY' as const, message: `There is no outside A2A agent ${input.name}` }));
    },
    listReachedShips: ({ party }) =>
      Promise.resolve(party === 'supplier' ? ok([{ shipId: 'shp_01m3tbfspe96yf1rnr4ank9cr2' as const, alias: 'acrm2345', statement: null }]) : err({ kind: 'PARTY_NOT_CREWED' as const, message: `The party ${party} is not crewed` })),
    cardAddressOf: (alias) => `https://gateway.example.com/gw/a2a/${alias}/.well-known/agent-card.json`,
    readPartyTools: ({ name }) => Promise.resolve(name === 'linear' ? ok({ tools: [{ name: 'list_issues', description: 'List issues', isReadOnly: true, isOn: true, isNew: false }] }) : err({ kind: 'NO_SUCH_PARTY' as const, message: `There is no outside MCP server ${name}` })),
    stateParty: ({ name }) => Promise.resolve(name === 'crm' ? ok({ capabilities: ['list_deals'] }) : err({ kind: 'NO_SUCH_PARTY' as const, message: `No party named ${name}` })),
    markTool: (input) => {
      marks.push(input);
      return Promise.resolve(ok({ capabilities: ['list_deals'] }));
    },
    switchTools: (input) => {
      toolSwitches.push(input);
      if (!input.actor.scopes.includes('gateway:approve')) {
        return Promise.resolve(err({ kind: 'NOT_AN_APPROVER' as const, message: "Switching an outside party's tools needs gateway:approve" }));
      }
      if (input.tools.includes('delete_project')) {
        return Promise.resolve(err({ kind: 'NO_SUCH_TOOL' as const, message: 'The MCP server of crm lists no tool delete_project now' }));
      }
      return Promise.resolve(ok({ tools: [...input.tools], isOn: input.isOn, statementRefusal: null }));
    },
    readListedScopes: ({ actor }) =>
      Promise.resolve(actor.scopes.includes('gateway:approve') ? ok([{ scope: 'crm:read-leads', description: 'Read leads in the CRM' }]) : err({ kind: 'NOT_AN_APPROVER' as const, message: 'Reading the scopes to require takes gateway:approve' })),
    checkApproving: ({ actor, name }) => {
      if (name === 'claude') {
        return Promise.resolve(err({ kind: 'NO_SUCH_PARTY' as const, message: 'There is no outside MCP server or A2A agent claude' }));
      }
      if (!actor.scopes.includes('gateway:approve')) {
        return Promise.resolve(err({ kind: 'NOT_AN_APPROVER' as const, message: 'Setting the scopes an outside party needs takes gateway:approve' }));
      }
      return Promise.resolve(name === 'erp' ? err({ kind: 'NOT_REACHABLE' as const, message: 'erp is not within your manage reach' }) : ok(undefined));
    },
    readScopeRequirements: ({ name }) =>
      Promise.resolve(name === 'crm' ? ok({ version: 2, party: ['crm:use'], tools: new Map([['update_lead', ['crm:write-leads']]]) }) : err({ kind: 'NO_SUCH_PARTY' as const, message: `There is no outside MCP server or A2A agent ${name}` })),
    setScopeRequirements: (input) => {
      requirementChanges.push(input);
      if (!input.actor.scopes.includes('gateway:approve')) {
        return Promise.resolve(err({ kind: 'NOT_AN_APPROVER' as const, message: 'Setting the scopes an outside party needs takes gateway:approve' }));
      }
      if (input.name === 'erp') {
        return Promise.resolve(err({ kind: 'NOT_REACHABLE' as const, message: 'erp is not within your manage reach' }));
      }
      if (input.version !== 2) {
        return Promise.resolve(err({ kind: 'CONFLICT' as const, message: 'The requirements changed since you opened this page' }));
      }
      if (input.party?.includes('crm:admin') === true) {
        return Promise.resolve(err({ kind: 'SCOPE_NOT_LISTED' as const, message: 'The fleet lists no scope crm:admin: define it first, or pick a listed one' }));
      }
      return Promise.resolve(ok({ requirements: { version: 3, party: input.party ?? ['crm:use'], tools: input.tools }, statementRefusal: null }));
    },
    slack: slackOf({ tooling: slackTooling, workspaces: slackWorkspaces, apps: slackApps, links: slackLinks }),
    readOutsideParties: () => Promise.resolve({ isOn: false }),
    setOutsideParties: (input) => {
      switched.push(input);
      if (input.isOn && !input.isOpenNetworkConfirmed) {
        return Promise.resolve(err({ kind: 'OPEN_NETWORK' as const, message: 'This fleet applies no network rules' }));
      }
      return Promise.resolve(ok({ isOn: input.isOn }));
    },
    listMine: (actor) =>
      Promise.resolve(actor.kind === 'account' ? ok([{ ...ORDERBOT_REQUEST, state: 'denied' as const, decidedBy: { kind: 'account' as const, accountId: 'acc-pieter' }, decidedAt: new Date('2026-10-21T09:00:00.000Z') }]) : err({ kind: 'NOT_AN_ACCOUNT' as const, message: 'Only a person signed in to the gateway has requests of their own' })),
    listToDecide: (actor) =>
      Promise.resolve(actor.scopes.includes('gateway:approve') ? ok([ORDERBOT_REQUEST]) : err({ kind: 'NOT_AN_APPROVER' as const, message: 'Deciding requests needs gateway:approve' })),
    decideRequest: (input) => {
      decisions.push(input);
      if (input.requestId === DECIDED) {
        return Promise.resolve(err({ kind: 'ALREADY_DECIDED' as const, message: 'This request was denied already' }));
      }
      return Promise.resolve(ok({ state: 'denied' as const, party: null }));
    },
  };
  return { context, approvals, marks, toolSwitches, requirementChanges, agentAdditions, agentMarks, decisions, switched, answers, changes, additions, focused, slack: { tooling: slackTooling, workspaces: slackWorkspaces, apps: slackApps, links: slackLinks } };
}

const SLACK_NOW = new Date('2026-10-27T09:00:00.000Z');
const SLACK_SHIP: ShipId = 'shp_01m3tbfspe96yf1rnr4ank9r1n';

/** The Slack procedures' use cases over Slack and the vault in memory. */
function slackOf({ tooling, workspaces, apps, links }: { tooling: ReturnType<typeof fakeSlackTooling>; workspaces: ReturnType<typeof memorySlackWorkspaces>; apps: ReturnType<typeof memorySlackApps>; links: ReturnType<typeof memorySlackLinks> }): Context['slack'] {
  const clock = { now: () => SLACK_NOW };
  const takeAccessToken = createTakeAccessToken({ slack: tooling.slack, workspaces, clock });
  const ships = fakeSlackShips([{ shipId: SLACK_SHIP, name: 'release-notes', kind: 'agent', status: 'crewed', summary: 'Writes the release notes' }]).port;
  const credentialOf: CredentialOf = (_actor, sent) => Promise.resolve(ok(sent));
  const addresses = SLACK_ADDRESSES;
  return {
    readSlack: createReadSlack({ workspaces, apps, ships }),
    listExposable: createListExposable({ ships, apps, proxyShips: fakeProxyShipKinds(), credentialOf }),
    exposeShip: createExposeShip({ slack: tooling.slack, apps, ships, proxyShips: fakeProxyShipKinds(), takeAccessToken, credentialOf, clock, addresses }),
    removeBot: createRemoveBot({ slack: tooling.slack, apps, ships, takeAccessToken, credentialOf }),
    connectSlack: createConnectSlack({ slack: tooling.slack, workspaces, apps, shipNames: fakeShipNames({ [OWNER]: 'charlotte' }), clock, addresses }),
    startInstall: createStartInstall({ slack: tooling.slack, apps, workspaces, takeAccessToken, states: plainInstallStates(), ships, credentialOf, clock, addresses }),
    disconnectSlack: createDisconnectSlack({ slack: tooling.slack, workspaces, apps, takeAccessToken }),
    readSlackLink: createReadSlackLink({ workspaces, apps, links, askToLink: createAskToLinkSlack({ steps: memorySlackLinkSteps(), connections: memoryConnectionStore(), sender: fakeCallSender(), newStepId: () => 'step-1', linkUrlOf: () => 'https://gateway.acme.test/slack/link' }) }),
    startLink: createStartLink({ workspaces, apps, signIn: fakeSlackSignIn().signIn, states: plainLinkStates(), crewPersonShip: (caller) => Promise.resolve('signedIn' in caller && caller.signedIn.personShipId !== null ? ok({ shipId: caller.signedIn.personShipId, crewToken: 'crew-person' }) : err({ kind: 'noPersonShip' as const })), clock, linkRedirectUrl: 'https://gateway.acme.test/gw/slack/link' }),
    unlinkSlack: createUnlinkSlack({ links }),
    readSlackDroppedOut: createReadSlackDroppedOut({ apps, links, routes: memoryRoutes(), defaults: routingDefaultsOf([{ job: 'decide', place: 'slack' }]) }),
  };
}

const APPROVAL = { requestId: 'a-1', name: 'crm', url: 'https://crm.example.com/mcp', credential: { kind: 'bearer' as const, token: 'crm-token' }, ownerShipId: OWNER };

type ApprovalInput = Parameters<ReturnType<typeof gatewayRouter.createCaller>['parties']['approve']>[0];

/** An input as it arrives over HTTP: anything, for the router's own parsing to judge. */
const asSent = (input: unknown): ApprovalInput => z.custom<ApprovalInput>(() => true).parse(input);

describe("argo approves parties through the gateway's API", () => {
  it("approves for argo's fleet, with the default concurrency limit of 4", async () => {
    const { context, approvals } = aContext(ARGO_COOKIE);

    await gatewayRouter.createCaller(context).parties.approve(APPROVAL);

    expect(approvals).toEqual([{ operatorFleetId: FLEET, ...APPROVAL, concurrencyLimit: 4, scopes: [], toolSwitches: null }]);
  });

  it('refuses a viewer, who only reads', async () => {
    const { context, approvals } = aContext(VIEWER_COOKIE);

    await expect(gatewayRouter.createCaller(context).parties.approve(APPROVAL)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(approvals).toEqual([]);
  });

  it('approves for a ship holding fleet:manage, by its own crew token (decision 0057)', async () => {
    const { context, approvals } = aContext(undefined, MANAGER_CREW);

    await gatewayRouter.createCaller(context).parties.approve(APPROVAL);

    expect(approvals).toEqual([{ operatorFleetId: FLEET, ...APPROVAL, concurrencyLimit: 4, scopes: [], toolSwitches: null }]);
  });

  it('refuses a ship that only reads, and lets it read the parties', async () => {
    const { context, approvals } = aContext(undefined, READER_CREW);

    await expect(gatewayRouter.createCaller(context).parties.approve(APPROVAL)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(gatewayRouter.createCaller(context).parties.list()).resolves.toEqual([]);
    expect(approvals).toEqual([]);
  });

  it('lets a viewer read the parties', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.list()).resolves.toEqual([]);
  });

  it.each([
    ['a URL that is not http or https', { ...APPROVAL, url: 'ftp://crm.example.com/mcp' }],
    ['an empty bearer token', { ...APPROVAL, credential: { kind: 'bearer', token: '' } }],
    ['client credentials without an issuer', { ...APPROVAL, credential: { kind: 'clientCredentials', clientId: 'gw', clientSecret: 's' } }],
    ['a concurrency limit of 0', { ...APPROVAL, concurrencyLimit: 0 }],
    ['a concurrency limit of 11, over the 10 calls core hands a proxy ship at once', { ...APPROVAL, concurrencyLimit: 11 }],
    ['a name that is no ship handle', { ...APPROVAL, name: 'the CRM' }],
  ])('refuses %s', async (_what, approval) => {
    const { context, approvals } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).parties.approve(asSent(approval))).rejects.toBeInstanceOf(TRPCError);
    expect(approvals).toEqual([]);
  });

  it('approves a server that asks for no credential (aeolus-fleet#1153)', async () => {
    const { context, approvals } = aContext(ARGO_COOKIE);

    await gatewayRouter.createCaller(context).parties.approve(asSent({ ...APPROVAL, credential: { kind: 'none' } }));

    expect(approvals[0]?.credential).toEqual({ kind: 'none' });
  });

  it('keeps the tools an approver switched on and off when adding a server (aeolus-fleet#1151)', async () => {
    const { context, approvals } = aContext(undefined, MANAGING_APPROVER_CREW);

    await gatewayRouter.createCaller(context).parties.approve({ ...APPROVAL, tools: [{ name: 'list_contacts', isOn: true }, { name: 'delete_project', isOn: false }] });

    expect(approvals[0]?.toolSwitches).toEqual(new Map([['list_contacts', true], ['delete_project', false]]));
  });

  it('refuses tools switched by an actor without gateway:approve, adding nothing', async () => {
    const { context, approvals } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).parties.approve({ ...APPROVAL, tools: [{ name: 'list_contacts', isOn: true }] })).rejects.toMatchObject({ code: 'FORBIDDEN', message: "Switching an outside party's tools needs gateway:approve" });
    expect(approvals).toEqual([]);
  });

  it('takes a concurrency limit of 10', async () => {
    const { context, approvals } = aContext(ARGO_COOKIE);

    await gatewayRouter.createCaller(context).parties.approve({ ...APPROVAL, concurrencyLimit: 10 });

    expect(approvals[0]?.concurrencyLimit).toBe(10);
  });
});

describe("an actor holding fleet:manage checks an outside MCP server through the gateway's API (F10)", () => {
  const CHECK = { url: 'https://mcp.linear.app/mcp', credential: { kind: 'bearer' as const, token: 'linear-token' } };

  it('answers the tools the server lists', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.check(CHECK)).resolves.toEqual({ tools: [{ name: 'list_issues', description: 'List issues', isReadOnly: true }] });
  });

  it('answers BAD_GATEWAY when the server cannot be listed', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.check({ ...CHECK, url: 'https://down.example.com/mcp' })).rejects.toMatchObject({ code: 'BAD_GATEWAY', message: 'The MCP server could not be listed: connect ECONNREFUSED' });
  });

  it('checks a server that asks for no credential (aeolus-fleet#1153)', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.check(z.custom<typeof CHECK>(() => true).parse({ ...CHECK, credential: { kind: 'none' } }))).resolves.toEqual({ tools: [{ name: 'list_issues', description: 'List issues', isReadOnly: true }] });
  });

  it('refuses an actor without fleet:manage', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.check(CHECK)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe("an actor reads an outside MCP server's tools through the gateway's API", () => {
  it('answers the tools the server lists now', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.tools({ name: 'linear' })).resolves.toEqual({ tools: [{ name: 'list_issues', description: 'List issues', isReadOnly: true, isOn: true, isNew: false }] });
  });

  it('answers NOT_FOUND for a server it does not know', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.tools({ name: 'notion' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe("an approver adds an outside A2A client through the gateway's API (decision 0060)", () => {
  const ADDITION = { requestId: 'a-2', name: 'supplier', ownerShipId: OWNER, scopes: ['fleet:read'] };

  it('answers the party and its bearer, shown once', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.addA2aClient(ADDITION)).resolves.toEqual({
      party: { name: 'supplier', kind: 'a2aClient', state: 'crewed', proxyShipId: null },
      bearer: 'bearer-1',
    });
  });

  it('refuses an actor not holding gateway:approve as FORBIDDEN', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.addA2aClient(ADDITION)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe("an approver adds an outside A2A agent by its card address through the gateway's API (slice 5)", () => {
  const ADDITION = { requestId: 'a-3', name: 'quotes', cardUrl: 'https://agent.supplier.example/.well-known/agent-card.json', credential: { kind: 'bearer' as const, token: 'tok-1' }, ownerShipId: OWNER, scopes: ['fleet:read'] };

  it('adds it as the actor, at 4 messages at once unless told, answering the party without its credential', async () => {
    const { context, agentAdditions } = aContext(undefined, APPROVER_CREW);

    await expect(gatewayRouter.createCaller(context).parties.addA2aAgent(ADDITION)).resolves.toEqual({
      name: 'quotes',
      kind: 'a2aAgent',
      cardUrl: 'https://agent.supplier.example/.well-known/agent-card.json',
      credentialKind: 'bearer',
      concurrencyLimit: 4,
      isRepeatable: true,
      state: 'crewed',
      proxyShipId: null,
    });
    expect(agentAdditions).toMatchObject([{ name: 'quotes', credential: { kind: 'bearer', token: 'tok-1' }, concurrencyLimit: 4, actor: { scopes: ['fleet:read', 'gateway:approve'] } }]);
  });

  it('takes an agent that asks for no credential, and a card read without TLS', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.addA2aAgent({ ...ADDITION, cardUrl: 'http://agent.internal:8080/.well-known/agent-card.json', credential: { kind: 'none' } })).resolves.toMatchObject({ credentialKind: 'none' });
  });

  it('refuses an actor not holding gateway:approve as FORBIDDEN', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.addA2aAgent(ADDITION)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('answers a card that cannot be read as BAD_GATEWAY, and an invalid one as BAD_REQUEST, saying why', async () => {
    const caller = gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context);

    await expect(caller.parties.addA2aAgent({ ...ADDITION, cardUrl: 'https://down.example/card.json' })).rejects.toMatchObject({ code: 'BAD_GATEWAY', message: 'The card of quotes could not be read: connection refused' });
    await expect(caller.parties.addA2aAgent({ ...ADDITION, cardUrl: 'https://broken.example/card.json' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'The card has no skill to state' });
  });

  it.each([
    ['a card address that is no http or https URL', { cardUrl: 'ftp://agent.supplier.example/card.json' }],
    ['more than 10 messages at once', { concurrencyLimit: 11 }],
  ])('refuses %s, adding nothing', async (_what, change) => {
    const { context, agentAdditions } = aContext(undefined, APPROVER_CREW);

    await expect(gatewayRouter.createCaller(context).parties.addA2aAgent({ ...ADDITION, ...change })).rejects.toBeInstanceOf(TRPCError);
    expect(agentAdditions).toEqual([]);
  });
});

describe("an approver marks an outside A2A agent not repeatable through the gateway's API (A9)", () => {
  it('marks it as the actor, answering the mark', async () => {
    const { context, agentMarks } = aContext(undefined, APPROVER_CREW);

    await expect(gatewayRouter.createCaller(context).parties.markA2aAgent({ name: 'quotes', isRepeatable: false })).resolves.toEqual({ isRepeatable: false, statementRefusal: null });
    expect(agentMarks).toMatchObject([{ name: 'quotes', isRepeatable: false }]);
  });

  it('answers FORBIDDEN to an actor without gateway:approve, and NOT_FOUND for an agent it does not know', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.markA2aAgent({ name: 'quotes', isRepeatable: false })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.markA2aAgent({ name: 'ledger', isRepeatable: false })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe("an actor reads an A2A client's card addresses through the gateway's API (decision 0060)", () => {
  it('answers the card address of each ship its proxy ship reaches now', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.cardAddresses({ name: 'supplier' })).resolves.toEqual({
      addresses: ['https://gateway.example.com/gw/a2a/acrm2345/.well-known/agent-card.json'],
    });
  });

  it('refuses a party that is not a crewed A2A client', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.cardAddresses({ name: 'claude' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});

type MarkInput = Parameters<ReturnType<typeof gatewayRouter.createCaller>['parties']['markTool']>[0];

describe("argo states a party's tools and marks them repeatable through the gateway's API", () => {
  it("states a party's proxy ship, answering its capabilities", async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.state({ name: 'crm' })).resolves.toEqual({ capabilities: ['list_deals'] });
  });

  it('answers NOT_FOUND for a party it does not know', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.state({ name: 'erp' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it("marks a tool for argo's fleet", async () => {
    const { context, marks } = aContext(ARGO_COOKIE);

    await gatewayRouter.createCaller(context).parties.markTool({ name: 'crm', tool: 'create_deal', isRepeatable: true });

    expect(marks).toEqual([{ fleetId: FLEET, name: 'crm', tool: 'create_deal', isRepeatable: true }]);
  });

  it('refuses a viewer a mark or a statement', async () => {
    const { context, marks } = aContext(VIEWER_COOKIE);
    const caller = gatewayRouter.createCaller(context);

    await expect(caller.parties.markTool({ name: 'crm', tool: 'create_deal', isRepeatable: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.parties.state({ name: 'crm' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(marks).toEqual([]);
  });

  it.each([
    ['an empty tool name', ''],
    ['a tool name over 128 characters', 'x'.repeat(129)],
  ])('refuses %s', async (_what, tool) => {
    const { context, marks } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).parties.markTool(z.custom<MarkInput>(() => true).parse({ name: 'crm', tool, isRepeatable: true }))).rejects.toBeInstanceOf(TRPCError);
    expect(marks).toEqual([]);
  });
});

describe("an approver switches an outside MCP server's tools through the gateway's API (aeolus-fleet#1151)", () => {
  it('switches the tools sent as the actor, answering the switch', async () => {
    const { context, toolSwitches } = aContext(undefined, APPROVER_CREW);

    await expect(gatewayRouter.createCaller(context).parties.switchTools({ name: 'crm', tools: ['create_deal', 'list_deals'], isOn: false })).resolves.toEqual({ tools: ['create_deal', 'list_deals'], isOn: false, statementRefusal: null });
    expect(toolSwitches.map(({ name, tools, isOn }) => ({ name, tools, isOn }))).toEqual([{ name: 'crm', tools: ['create_deal', 'list_deals'], isOn: false }]);
  });

  it('answers BAD_REQUEST for a switch naming no tool', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.switchTools({ name: 'crm', tools: [], isOn: true })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('answers FORBIDDEN to an actor without gateway:approve', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.switchTools({ name: 'crm', tools: ['create_deal'], isOn: false })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('answers NOT_FOUND for a tool the server does not list now', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.switchTools({ name: 'crm', tools: ['delete_project'], isOn: true })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe("anyone reads, and an approver sets, the scopes an outside party needs through the gateway's API (gateway scopes 4.2)", () => {
  it('reads the requirements and their version, each tool by name', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.scopeRequirements({ name: 'crm' })).resolves.toEqual({
      version: 2,
      party: ['crm:use'],
      tools: [{ tool: 'update_lead', scopes: ['crm:write-leads'] }],
    });
  });

  it('answers NOT_FOUND for a party with no requirements to read', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.scopeRequirements({ name: 'claude' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('sets them as the actor on the version read, answering them changed', async () => {
    const { context, requirementChanges } = aContext(undefined, APPROVER_CREW);

    await expect(
      gatewayRouter.createCaller(context).parties.setScopeRequirements({ name: 'crm', version: 2, party: ['crm:read-leads'], tools: [{ tool: 'update_lead', scopes: ['crm:write-leads'] }, { tool: 'read_lead', scopes: [] }] }),
    ).resolves.toEqual({ version: 3, party: ['crm:read-leads'], tools: [{ tool: 'update_lead', scopes: ['crm:write-leads'] }, { tool: 'read_lead', scopes: [] }], statementRefusal: null });
    expect(requirementChanges.map(({ as, name, version, party, tools }) => ({ as, name, version, party, tools }))).toEqual([
      { as: { cookie: undefined, crewToken: APPROVER_CREW }, name: 'crm', version: 2, party: ['crm:read-leads'], tools: new Map([['update_lead', ['crm:write-leads']], ['read_lead', []]]) },
    ]);
  });

  it("leaves the party's set as it is when none is sent", async () => {
    const { context, requirementChanges } = aContext(undefined, APPROVER_CREW);

    await gatewayRouter.createCaller(context).parties.setScopeRequirements({ name: 'crm', version: 2, tools: [{ tool: 'update_lead', scopes: ['crm:write-leads'] }] });

    expect(requirementChanges[0]?.party).toBeUndefined();
  });

  it.each([
    { code: 'FORBIDDEN', what: 'an actor without gateway:approve', cookie: ARGO_COOKIE, crewToken: undefined, change: { version: 2, party: ['crm:use'] } },
    { code: 'CONFLICT', what: 'a change on requirements changed since', cookie: undefined, crewToken: APPROVER_CREW, change: { version: 1, party: ['crm:use'] } },
    { code: 'BAD_REQUEST', what: 'a scope the fleet does not list', cookie: undefined, crewToken: APPROVER_CREW, change: { version: 2, party: ['crm:admin'] } },
    { code: 'FORBIDDEN', what: "an approver outside the proxy ship's manage reach", cookie: undefined, crewToken: APPROVER_CREW, change: { name: 'erp', version: 2, party: ['crm:use'] } },
  ])('answers $code to $what', async ({ code, cookie, crewToken, change }) => {
    await expect(gatewayRouter.createCaller(aContext(cookie, crewToken).context).parties.setScopeRequirements({ name: 'crm', tools: [], ...change })).rejects.toMatchObject({ code });
  });
});

describe("an approver's page reads what it may change through the gateway's API (gateway scopes 4.3)", () => {
  it('answers every scope the fleet lists, with its description, to an approver', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.listedScopes()).resolves.toEqual({ scopes: [{ scope: 'crm:read-leads', description: 'Read leads in the CRM' }] });
  });

  it('answers FORBIDDEN to an actor without gateway:approve asking the listed scopes', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.listedScopes()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('answers that an approver within manage reach approves the party', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.approving({ name: 'crm' })).resolves.toEqual({ isApproving: true, reason: null });
  });

  it.each([
    { what: 'an actor without gateway:approve', cookie: ARGO_COOKIE, crewToken: undefined, name: 'crm', reason: 'Setting the scopes an outside party needs takes gateway:approve' },
    { what: "an approver outside the proxy ship's manage reach", cookie: undefined, crewToken: APPROVER_CREW, name: 'erp', reason: 'erp is not within your manage reach' },
  ])('answers that $what does not approve the party, and why', async ({ cookie, crewToken, name, reason }) => {
    await expect(gatewayRouter.createCaller(aContext(cookie, crewToken).context).parties.approving({ name })).resolves.toEqual({ isApproving: false, reason });
  });

  it('answers NOT_FOUND for a name that is no outside MCP server or A2A agent', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).parties.approving({ name: 'claude' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('argo pre-registers MCP clients through the gateway\'s API', () => {
  it("registers a client for argo's fleet, answering its secret once", async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).oauth.registerClient({ name: 'Cursor', redirectUris: ['https://cursor.example.com/callback'], isConfidential: true })).resolves.toEqual({
      clientId: 'client-1',
      clientSecret: 's',
    });
  });

  it('refuses a viewer', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).oauth.registerClient({ name: 'Cursor', redirectUris: ['https://cursor.example.com/callback'], isConfidential: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('answers BAD_REQUEST to redirect URIs it refuses', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).oauth.registerClient({ name: 'Cursor', redirectUris: [], isConfidential: true })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

type DecideInput = Parameters<ReturnType<typeof gatewayRouter.createCaller>['requests']['decide']>[0];

describe("an approver adds a client party that signs in with client credentials through the gateway's API (vendor platforms V4)", () => {
  const ADDITION = { requestId: 'a-1', name: 'agentcore', ownerShipId: OWNER, scopes: ['fleet:read'] };

  it('adds it as the actor, and answers its client id and secret', async () => {
    const { context, additions } = aContext(undefined, APPROVER_CREW);

    await expect(gatewayRouter.createCaller(context).parties.addClient(ADDITION)).resolves.toEqual({
      party: { name: 'agentcore', kind: 'mcpClient', clientId: 'client-agentcore', state: 'crewed', proxyShipId: null },
      clientId: 'client-agentcore',
      clientSecret: 'client-secret',
    });
    expect(additions).toEqual([{ actor: { fleetId: FLEET, kind: 'ship', shipId: MANAGER, scopes: ['fleet:read', 'gateway:approve'] }, ...ADDITION }]);
  });

  it('answers FORBIDDEN to an actor without gateway:approve', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, READER_CREW).context).parties.addClient(ADDITION)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses a name that is no ship handle, adding nothing', async () => {
    const { context, additions } = aContext(undefined, APPROVER_CREW);

    await expect(gatewayRouter.createCaller(context).parties.addClient({ ...ADDITION, name: 'Agent Core' })).rejects.toBeInstanceOf(TRPCError);
    expect(additions).toEqual([]);
  });

  it("answers a client party crewed again with its new client secret, this once (V8)", async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, MANAGER_CREW).context).parties.crew({ name: 'agentcore', secret: 'aeolus_sk_v1_new' })).resolves.toEqual({
      name: 'agentcore',
      kind: 'mcpClient',
      clientId: 'client-agentcore',
      state: 'crewed',
      proxyShipId: null,
      clientSecret: 'new-client-secret',
    });
  });
});

describe("an approver decides pending requests through the gateway's API (decision 0056)", () => {
  it('lists the requests to decide, their times as ISO text', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).requests.toDecide()).resolves.toEqual([
      { ...ORDERBOT_REQUEST, askedAt: '2026-10-20T09:00:00.000Z', expiresAt: '2026-10-27T09:00:00.000Z', decidedAt: null },
    ]);
  });

  it('answers FORBIDDEN to an actor without gateway:approve', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, READER_CREW).context).requests.toDecide()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('decides as the actor, with the owner and scopes given', async () => {
    const { context, decisions } = aContext(undefined, APPROVER_CREW);
    const decision = { kind: 'approve' as const, party: { name: 'orderbot', ownerShipId: OWNER, scopes: ['fleet:read'] } };

    await gatewayRouter.createCaller(context).requests.decide({ requestId: REQUEST_ID, decision });

    expect(decisions).toEqual([{ actor: { fleetId: FLEET, kind: 'ship', shipId: MANAGER, scopes: ['fleet:read', 'gateway:approve'] }, requestId: REQUEST_ID, decision }]);
  });

  it('approves a server that asks for no credential (aeolus-fleet#1153)', async () => {
    const { context, decisions } = aContext(undefined, APPROVER_CREW);
    const decision = { kind: 'approve', party: { name: 'vault', ownerShipId: OWNER, scopes: [] }, server: { credential: { kind: 'none' }, concurrencyLimit: 4 } };

    await gatewayRouter.createCaller(context).requests.decide(z.custom<DecideInput>(() => true).parse({ requestId: REQUEST_ID, decision }));

    expect(decisions[0]?.decision).toEqual(decision);
  });

  it('answers CONFLICT to a request decided already', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined, APPROVER_CREW).context).requests.decide({ requestId: DECIDED, decision: { kind: 'deny' } })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it.each([
    ['a decision it does not know', { requestId: REQUEST_ID, decision: { kind: 'hold' } }],
    ['an owner that is no ship id', { requestId: REQUEST_ID, decision: { kind: 'approve', party: { name: 'orderbot', ownerShipId: 'charlotte', scopes: [] } } }],
    ['a name that is no ship handle', { requestId: REQUEST_ID, decision: { kind: 'approve', party: { name: 'Order Bot', ownerShipId: OWNER, scopes: [] } } }],
  ])('refuses %s, deciding nothing', async (_what, input) => {
    const { context, decisions } = aContext(undefined, APPROVER_CREW);

    await expect(gatewayRouter.createCaller(context).requests.decide(z.custom<DecideInput>(() => true).parse(input))).rejects.toBeInstanceOf(TRPCError);
    expect(decisions).toEqual([]);
  });
});

describe("outside parties are switched per fleet through the gateway's API (interop I-3)", () => {
  it('reads whether they are on', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).outsideParties.status()).resolves.toEqual({ isOn: false });
  });

  it("switches them as the actor, with the actor's own credential to read the network", async () => {
    const { context, switched } = aContext(undefined, MANAGER_CREW);

    await gatewayRouter.createCaller(context).outsideParties.set({ isOn: true, isOpenNetworkConfirmed: true });

    expect(switched).toEqual([{ actor: { fleetId: FLEET, kind: 'ship', shipId: MANAGER, scopes: ['fleet:read', 'fleet:manage'] }, as: { cookie: undefined, crewToken: MANAGER_CREW }, isOn: true, isOpenNetworkConfirmed: true }]);
  });

  it('answers PRECONDITION_FAILED with the warning for an open network, until it is confirmed', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).outsideParties.set({ isOn: true, isOpenNetworkConfirmed: false })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'This fleet applies no network rules',
    });
  });
});

describe("a person reads and deals with their person ship's deliveries through the gateway's API, signed in to its pages", () => {
  it('reads what waits, by titles only', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.inbox()).resolves.toEqual({
      waiting: 1,
      deliveries: [{ deliveryId: DELIVERY, from: 'prd-writer', fromShipId: 'shp_01m3tbfspe96yf1rnr4ank0prd', title: 'Publish the PRD draft to Linear?', sentAt: '2026-10-20T09:00:00.000Z', job: 'decide', pick: null }],
      opened: [],
    });
  });

  it('is refused FORBIDDEN in a fleet the gateway does not serve', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller({ ...context, isServed: () => Promise.resolve(false) }).people.inbox()).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The gateway is off for this fleet' });
  });

  it('reads the count of what waits on the person as their own account', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.waitingCount()).resolves.toEqual({ count: 4 });
  });

  it('reads Bridge home: what waits with its count, and the stay-aware feed (Bridge, CC18)', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.home()).resolves.toMatchObject({ waiting: { count: 1 }, stayAware: [] });
  });

  it('reads a page of the record after the cursor it names (Bridge, CC12)', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.record({ cursor: 'dlv_01m3tbfspe96yf1rnr4ank0001' })).resolves.toMatchObject({ items: [{ state: 'done', outcome: { place: 'bridge', kind: 'seen' } }], nextCursor: 'dlv_01m3tbfspe96yf1rnr4ank0001' });
  });

  it('refuses a record cursor that is no delivery id', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.record({ cursor: 'msg_01m3tbfspe96yf1rnr4ank0001' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('opens one, whole', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.open({ deliveryId: DELIVERY })).resolves.toMatchObject({ contentType: 'text/plain', payload: 'Publish it?', meetingId: null });
  });

  it('answers one it opened, and is done with another, as its own account', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);
    const caller = gatewayRouter.createCaller(context);

    await caller.people.answer({ deliveryId: DELIVERY, contentType: 'text/plain', payload: 'Yes' });
    await caller.people.done({ deliveryId: DELIVERY });

    expect(answers).toEqual([
      { grantId: PERSON_TOKEN, deliveryId: DELIVERY, contentType: 'text/plain', payload: 'Yes' },
      { grantId: PERSON_TOKEN, deliveryId: DELIVERY },
    ]);
  });

  it('marks a step done or cannot with the note, in Bridge, as its own account (Bridge, CC14)', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);
    const caller = gatewayRouter.createCaller(context);

    await caller.people.done({ deliveryId: DELIVERY, outcome: 'cannot', note: 'I have no right to create repositories there' });

    expect(answers).toEqual([{ grantId: PERSON_TOKEN, deliveryId: DELIVERY, outcome: 'cannot', note: 'I have no right to create repositories there' }]);
  });

  it("refuses a step's note over the fleet's payload limit, or an outcome other than done or cannot, marking nothing", async () => {
    const { context, answers } = aContext(PERSON_COOKIE);
    const caller = gatewayRouter.createCaller(context);

    await expect(caller.people.done({ deliveryId: DELIVERY, outcome: 'done', note: 'é'.repeat(PAYLOAD_MAX_BYTES / 2 + 1) })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    // @ts-expect-error -- the outcome a page could send that is neither done nor cannot, which the type rules out.
    await expect(caller.people.done({ deliveryId: DELIVERY, outcome: 'later' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(answers).toEqual([]);
  });

  it("refuses an answer over the fleet's payload limit in UTF-8 bytes, though under it in characters, sending nothing", async () => {
    const { context, answers } = aContext(PERSON_COOKIE);
    const overInBytes = 'é'.repeat(PAYLOAD_MAX_BYTES / 2 + 1);

    await expect(gatewayRouter.createCaller(context).people.answer({ deliveryId: DELIVERY, contentType: 'text/plain', payload: overInBytes })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(answers).toEqual([]);
  });

  it('reads the basket, and its count for the navigation (Bridge, section 9)', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);

    await expect(caller.people.basket()).resolves.toMatchObject({ toSend: 1, entries: [{ questionId: QUESTION_ID, option: 2, standing: { kind: 'waiting' } }] });
    await expect(caller.people.basketCount()).resolves.toEqual({ count: 1 });
  });

  it('puts an answer in the basket, and sends the basket, as its own account', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);
    const caller = gatewayRouter.createCaller(context);

    await expect(caller.people.putInBasket({ deliveryId: DELIVERY, option: 2, optionLabel: "Harbour first, on today's look", note: 'Harbour first' })).resolves.toEqual({ questionId: QUESTION_ID, option: 2, note: 'Harbour first' });
    await expect(caller.people.sendBasket()).resolves.toEqual({ sending: 1, skipped: [] });
    expect(answers).toEqual([
      { grantId: PERSON_TOKEN, deliveryId: DELIVERY, option: '2', optionLabel: "Harbour first, on today's look", note: 'Harbour first' },
      { grantId: PERSON_TOKEN, sent: 'basket' },
    ]);
  });

  it('puts a note alone in the basket, with no option', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.putInBasket({ deliveryId: DELIVERY, option: null, optionLabel: null, note: 'Ask me after the demo' })).resolves.toEqual({ questionId: QUESTION_ID, option: null, note: 'Ask me after the demo' });
    expect(answers).toEqual([{ grantId: PERSON_TOKEN, deliveryId: DELIVERY, option: 'null', optionLabel: 'null', note: 'Ask me after the demo' }]);
  });

  it('refuses an option that is no whole number from 1, putting nothing in the basket', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.putInBasket({ deliveryId: DELIVERY, option: 1.5, optionLabel: 'Compact look first', note: '' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(answers).toEqual([]);
  });

  it('says a delivery that asks no question goes in no basket, an entry being sent cannot be removed, and one not in the basket is not found', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);

    await expect(caller.people.putInBasket({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank9txt', option: 1, optionLabel: 'Compact look first', note: '' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(caller.people.removeFromBasket({ questionId: QUESTION_ID })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(caller.people.removeFromBasket({ questionId: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reads one whole by its delivery id, without opening it', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.item({ deliveryId: READ_DELIVERY })).resolves.toMatchObject({ contentType: 'text/plain', payload: 'Publish it?', meetingId: null, messageId: 'msg_01m3tbfspe96yf1rnr4ank0001', places: ['chat'], inBasket: null });
  });

  it('says a delivery that is not its own is not found when read', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.item({ deliveryId: 'dlv_01m3tbfspe96yf1rnr4ank0zzz' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reads a page of the exchange with one ship, from the newest, older than a delivery, newer, or around a message', async () => {
    const { context } = aContext(PERSON_COOKIE);
    const people = gatewayRouter.createCaller(context).people;

    await expect(people.exchange({ otherShipId: EXCHANGE_SHIP })).resolves.toEqual({ items: [], olderCursor: DELIVERY, newerCursor: null });
    await expect(people.exchange({ otherShipId: EXCHANGE_SHIP, before: READ_DELIVERY })).resolves.toMatchObject({ olderCursor: null });
    await expect(people.exchange({ otherShipId: EXCHANGE_SHIP, after: READ_DELIVERY })).resolves.toMatchObject({ items: [] });
    await expect(people.exchange({ otherShipId: EXCHANGE_SHIP, around: EXCHANGE_MESSAGE })).resolves.toMatchObject({ items: [] });
  });

  it('refuses an exchange page that starts from more than one place', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.exchange({ otherShipId: EXCHANGE_SHIP, before: READ_DELIVERY, around: EXCHANGE_MESSAGE })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('says a ship that is not in the fleet is not found when its exchange is read', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.exchange({ otherShipId: 'shp_01m3tbfspe96yf1rnr4ank0zzz' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('types the unseen plain message count in every exchange', () => {
    type Exchanges = Awaited<ReturnType<ReturnType<typeof gatewayRouter.createCaller>['people']['exchanges']>>;
    expectTypeOf<Exchanges['items'][number]>().toHaveProperty('unseenPlainMessages').toEqualTypeOf<number>();
  });

  it('lists the exchanges after a cursor', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.exchanges({ cursor: EXCHANGE_MESSAGE })).resolves.toEqual({ items: [], nextCursor: EXCHANGE_MESSAGE });
    await expect(gatewayRouter.createCaller(context).people.exchanges({})).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('marks an exchange seen up to a message and says how many it acknowledged', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.seenUpTo({ otherShipId: EXCHANGE_SHIP, messageId: EXCHANGE_MESSAGE })).resolves.toEqual({ acknowledged: 2 });
  });

  it('says a message that is not in the exchange is not found when it is marked seen', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.seenUpTo({ otherShipId: EXCHANGE_SHIP, messageId: 'msg_01m3tbfspe96yf1rnr4ank0zzz' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('says a delivery that no longer waits is not found', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.open({ deliveryId: 'dlv_gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('asks a person whose sign-in ended to sign in again', async () => {
    const { context } = aContext(SIGNED_OUT_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.inbox()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it("reads, opens and answers as the account their shared sign-in names in the page's fleet (header design H5)", async () => {
    const { context, answers } = aContext(undefined);
    const caller = gatewayRouter.createCaller({ ...context, signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET });

    await expect(caller.people.inbox()).resolves.toMatchObject({ waiting: 1 });
    await expect(caller.people.open({ deliveryId: DELIVERY })).resolves.toMatchObject({ payload: 'Publish it?' });
    await caller.people.done({ deliveryId: DELIVERY });
    expect(answers).toEqual([{ grantId: SHARED_ACCOUNT_TOKEN, deliveryId: DELIVERY }]);
  });

  it("refuses an account by its console session in a sentence: its person ship's deliveries open on the gateway's pages", async () => {
    const { context } = aContext(ACCOUNT_CONSOLE_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.inbox()).rejects.toMatchObject({ code: 'FORBIDDEN', message: "Open the gateway's pages, signed in with your account, to read your person ship's deliveries" });
  });

  it('refuses any other actor: only a person has a person ship', async () => {
    const { context } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.inbox()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe("an account reads the overview's notice of argo's read rule through the gateway's API (argo's inbox, section 4)", () => {
  it('tells the account allowed as argo what the gateway answers for it', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.argoInboxNotice()).resolves.toEqual({ kind: 'notLetRead', gatewayShip: { shipId: MANAGER, name: 'gateway' } });
  });

  it('tells any actor but an account nothing, as only an account is allowed as argo', async () => {
    const { context } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.argoInboxNotice()).resolves.toEqual({ kind: 'none' });
  });
});

describe("an account reads Bridge's argo section through the gateway's API (argo's inbox, AI4)", () => {
  it('reads the section the gateway answers for an account allowed as argo', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.argoSection()).resolves.toEqual(ARGO_SECTION);
  });

  it('reads no section as any actor but an account, as only an account is allowed as argo', async () => {
    const { context } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.argoSection()).resolves.toBeNull();
  });
});

describe("a person reads Your fleet through the gateway's API (Bridge home)", () => {
  it('reads the numbers and the tiles by group, as the fleet answers their account', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.yourFleet()).resolves.toEqual(YOUR_FLEET);
  });

  it('is forbidden to an account the fleet does not let read it', async () => {
    const { context } = aContext(PERSON_COOKIE);
    const refused = { ...context, readYourFleet: () => Promise.resolve(err({ kind: 'SCOPE_NOT_HELD' as const, message: 'fleet.list needs the fleet:read scope' })) };

    await expect(gatewayRouter.createCaller(refused).people.yourFleet()).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'fleet.list needs the fleet:read scope' });
  });

  it('says why when the fleet does not list its ships', async () => {
    const { context } = aContext(PERSON_COOKIE);
    const unavailable = { ...context, readYourFleet: () => Promise.resolve(err({ kind: 'FLEET_UNAVAILABLE' as const, message: 'The fleet did not list its ships: The fleet did not answer' })) };

    await expect(gatewayRouter.createCaller(unavailable).people.yourFleet()).rejects.toMatchObject({ code: 'BAD_GATEWAY', message: 'The fleet did not list its ships: The fleet did not answer' });
  });
});

describe("a client reads the fleet's retention, through the API", () => {
  it('answers the days and from when messages are kept', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.fleetRetention()).resolves.toEqual({ days: 90, keptFrom: '2026-08-10T00:00:00.000Z' });
  });

  it('is forbidden to an account the fleet does not let read it', async () => {
    const { context } = aContext(PERSON_COOKIE);
    const refused = { ...context, readFleetRetention: () => Promise.resolve(err({ kind: 'SCOPE_NOT_HELD' as const, message: 'no scope' })) };

    await expect(gatewayRouter.createCaller(refused).people.fleetRetention()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('the shell reads how many ships have an alert, through the API', () => {
  it("answers the fleet's number", async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.fleetAlertCount()).resolves.toEqual({ count: 2 });
  });

  it('is forbidden to an account the fleet does not let read it', async () => {
    const { context } = aContext(PERSON_COOKIE);
    const refused = { ...context, readFleetAlertCount: () => Promise.resolve(err({ kind: 'SCOPE_NOT_HELD' as const, message: 'no scope' })) };

    await expect(gatewayRouter.createCaller(refused).people.fleetAlertCount()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('a person turns on the channels that wake them, through the API (wake a person, W8)', () => {
  const FIREFOX = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/firefox-1', keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) }, browser: 'Firefox on Linux' };

  it('reads whether email is offered, and web push with its key', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.wakeChannels()).resolves.toEqual({ email: { isOffered: true }, webPush: { publicKey: WEB_PUSH_KEY, browsers: [] } });
  });

  it('turns web push on for a browser, with the fleet name their shared sign-in states, and reads it with when it was turned on', async () => {
    const { context, answers } = aContext(undefined);
    const signIns = fakeSharedSignIn({});
    const caller = gatewayRouter.createCaller({ ...context, signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET, accountApps: (signIn) => signIns.apps(signIn) });

    await caller.people.turnOnWebPush(FIREFOX);

    expect(answers).toEqual([{ grantId: SHARED_ACCOUNT_TOKEN, webPushOn: FIREFOX.endpoint, browser: 'Firefox on Linux', fleetName: 'Acme' }]);
    await expect(caller.people.wakeChannels()).resolves.toMatchObject({ webPush: { publicKey: WEB_PUSH_KEY, browsers: [{ endpoint: FIREFOX.endpoint, browser: 'Firefox on Linux', addedAt: '2026-10-23T10:00:00.000Z', isGone: false }] } });
  });

  it('turns web push on with a subscription that replaces the endpoint its push service ended', async () => {
    const { context, answers } = aContext(undefined);
    const signIns = fakeSharedSignIn({});
    const caller = gatewayRouter.createCaller({ ...context, signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET, accountApps: (signIn) => signIns.apps(signIn) });

    await caller.people.turnOnWebPush({ ...FIREFOX, replacedEndpoint: 'https://updates.push.services.mozilla.com/wpush/v2/firefox-0' });

    expect(answers).toEqual([{ grantId: SHARED_ACCOUNT_TOKEN, webPushOn: FIREFOX.endpoint, browser: 'Firefox on Linux', fleetName: 'Acme', replacedEndpoint: 'https://updates.push.services.mozilla.com/wpush/v2/firefox-0' }]);
  });

  it('refuses a subscription the push service could not have given, saying why', async () => {
    const { context } = aContext(undefined);
    const signIns = fakeSharedSignIn({});
    const caller = gatewayRouter.createCaller({ ...context, signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET, accountApps: (signIn) => signIns.apps(signIn) });

    await expect(caller.people.turnOnWebPush({ ...FIREFOX, endpoint: 'http://push.example/firefox' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: "The push service's endpoint must be an https URL of at most 2048 characters" });
  });

  it('says pagasae did not answer, turning nothing on, as it names the fleet', async () => {
    const { context, answers } = aContext(undefined);
    const caller = gatewayRouter.createCaller({ ...context, signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET, accountApps: (signIn) => fakeSharedSignIn({ isAvailable: false }).apps(signIn) });

    await expect(caller.people.turnOnWebPush(FIREFOX)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(answers).toEqual([]);
  });

  it('removes a browser as its own account', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await gatewayRouter.createCaller(context).people.turnOffWebPush({ endpoint: FIREFOX.endpoint });

    expect(answers).toEqual([{ grantId: PERSON_TOKEN, webPushOff: FIREFOX.endpoint }]);
  });

  it('refuses any other actor: only a person is woken', async () => {
    const { context } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.wakeChannels()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('a person sets quiet hours and quiet ships through the API (preferences design)', () => {
  it('sets quiet hours as times of the day, kept as minutes of the day', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await gatewayRouter.createCaller(context).people.setQuietHours({ isOn: true, from: '22:00', to: '07:05', timeZone: 'Europe/Brussels' });

    expect(answers).toEqual([{ grantId: PERSON_TOKEN, quietHours: 'on 1320-425 Europe/Brussels' }]);
  });

  it('reads quiet hours as times of the day, since and until when they hold, and how many arrived since', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.quietHours()).resolves.toEqual({ isOn: true, window: { from: '22:00', to: '07:05', timeZone: 'Europe/Brussels' }, quietNow: { since: '2026-11-06T21:00:00.000Z', until: '2026-11-07T06:05:00.000Z', arrived: 3 } });
  });

  it('refuses a time that is not one of the day, setting nothing', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.setQuietHours({ isOn: true, from: '24:00', to: '07:00', timeZone: 'UTC' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(answers).toEqual([]);
  });

  it('quiets a ship as its own account', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await gatewayRouter.createCaller(context).people.turnShipQuiet({ shipId: QUIET_SHIP_ID, name: 'watcher', isQuiet: true });

    expect(answers).toEqual([{ grantId: PERSON_TOKEN, quietShip: `${QUIET_SHIP_ID} watcher quiet` }]);
  });

  it('lists quiet ships and the quiet ones among those asked, each since when', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);
    const watcher = { shipId: QUIET_SHIP_ID, name: 'watcher', since: '2026-11-06T21:00:00.000Z' };

    expect({ listed: await caller.people.quietShips({ cursor: null }), among: await caller.people.quietAmong({ shipIds: [QUIET_SHIP_ID] }) }).toEqual({ listed: { ships: [watcher], nextCursor: null }, among: [watcher] });
  });

  it('reads how many questions and steps wait from each of the ships asked', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);

    await expect(caller.people.waitingAmong({ shipIds: [QUIET_SHIP_ID] })).resolves.toEqual([{ shipId: QUIET_SHIP_ID, count: 2 }]);
  });

  it('refuses to be asked about the waiting of more than 100 ships at once', async () => {
    const shipIds = Array.from({ length: 101 }, () => QUIET_SHIP_ID);

    await expect(gatewayRouter.createCaller(aContext(PERSON_COOKIE).context).people.waitingAmong({ shipIds })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('refuses to be asked about more than 100 ships at once', async () => {
    const shipIds = Array.from({ length: 101 }, () => QUIET_SHIP_ID);

    await expect(gatewayRouter.createCaller(aContext(PERSON_COOKIE).context).people.quietAmong({ shipIds })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('refuses any other actor: only a person sets their quiet hours', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).people.quietHours()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('a person routes each job to the places that show it, through the API (Bridge, section 8)', () => {
  it('turns Slack on for decide as its own account, and reads it on', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);
    const caller = gatewayRouter.createCaller(context);

    await caller.people.turnRoute({ job: 'decide', place: 'slack', isOn: true });

    await expect(caller.people.routing()).resolves.toEqual({
      offered: { slack: true, chat: true, 'web-push': true, email: false },
      jobs: [{ job: 'decide', places: { slack: true, chat: true, 'web-push': false, email: false } }],
    });
    expect(answers).toEqual([{ grantId: PERSON_TOKEN, route: 'decide:slack:on' }]);
  });

  it('refuses a job or a place it does not know, turning nothing', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    // @ts-expect-error -- a job a page could send that Bridge does not know, which the type rules out.
    await expect(gatewayRouter.createCaller(context).people.turnRoute({ job: 'gossip', place: 'slack', isOn: true })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(answers).toEqual([]);
  });

  it('says a place is not offered, turning nothing', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.turnRoute({ job: 'decide', place: 'email', isOn: true })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: 'This gateway sends no email' });
  });

  it('refuses any other actor: only a person routes their jobs', async () => {
    const { context } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.routing()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('reads the chats connected as its own account, by name', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.chats()).resolves.toEqual({ names: ['claude.ai'] });
  });

  it('refuses the chats to any other actor', async () => {
    const { context } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.chats()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe("a person takes part in a meeting through the gateway's API, signed in to its pages (decision 0061, M19)", () => {
  it('reads meetings with something new without requiring meeting ids', async () => {
    const { context } = aContext(PERSON_COOKIE);
    await expect(gatewayRouter.createCaller(context).people.unseenMeetings()).resolves.toEqual([{ meetingId: HEADS_MEETING_ID, count: 2 }]);
  });

  it('refuses meetings with something new to a caller who is not a person', async () => {
    const { context } = aContext(ARGO_COOKIE);
    await expect(gatewayRouter.createCaller(context).people.unseenMeetings()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('reads unseen contribution counts for the meetings requested by the signed-in person', async () => {
    const { context } = aContext(PERSON_COOKIE);
    await expect(gatewayRouter.createCaller(context).people.unseenContributions({ meetingIds: [HEADS_MEETING_ID] })).resolves.toEqual([{ meetingId: HEADS_MEETING_ID, count: 2 }]);
  });

  it('refuses more than one page of meeting counts', async () => {
    const { context } = aContext(PERSON_COOKIE);
    await expect(gatewayRouter.createCaller(context).people.unseenContributions({ meetingIds: Array.from({ length: 21 }, () => HEADS_MEETING_ID) })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('reads a meeting with its times in ISO 8601, and where they stand on its mic', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.meeting({ meetingId: HEADS_MEETING_ID })).resolves.toMatchObject({
      personShipId: OWNER,
      meetingId: HEADS_MEETING_ID,
      openedAt: '2026-10-24T09:00:00.000Z',
      endedAt: null,
      contributions: { items: [{ payload: 'Round robin: marketing first', sentAt: '2026-10-24T09:01:00.000Z' }], nextCursor: null },
      yourMic: { kind: 'requested', place: 1 },
    });
  });

  it('reads a selected round and the next crew progress page as the signed-in person before joining', async () => {
    // Given a person who has not joined the meeting, and core permits the read.
    const { context } = aContext(PERSON_COOKIE);
    if (context.person === undefined) throw new Error('Person API is required');
    const asked: unknown[] = [];
    context.person.readMeeting = (input) => { asked.push(input); return Promise.resolve(ok({ meeting: aMeetingRead({ participants: [] }), mic: { kind: 'none' } })); };
    const callId = 'msg_01m5qa5j85mgd4z61d9c2k0004';

    // When the person reads a particular round and advances its crew progress page.
    await gatewayRouter.createCaller(context).people.meeting({ meetingId: HEADS_MEETING_ID, callId, progressCursor: OWNER });

    // Then the authenticated person and both cursors reach core without a participation gate.
    expect(asked).toEqual([{ caller: { fleetId: FLEET_ID, signedIn: { accountToken: PERSON_TOKEN, personShipId: OWNER } }, meetingId: HEADS_MEETING_ID, callId, progressCursor: OWNER }]);
  });

  it('says a meeting they take no part in is not found', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.meeting({ meetingId: 'mtg_01m5qa5j85mgd4z61d9c2k4zzz' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('contributes to a meeting as their own account, once under the key the page gives', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await gatewayRouter.createCaller(context).people.contribute({ meetingId: HEADS_MEETING_ID, payload: 'Marketing is on track', idempotencyKey: 'page-1' });

    expect(answers).toEqual([{ grantId: PERSON_TOKEN, to: JSON.stringify({ kind: 'meeting', meetingId: HEADS_MEETING_ID }), contentType: 'text/plain', payload: 'Marketing is on track', idempotencyKey: 'page-1' }]);
  });

  it("refuses a contribution over the fleet's payload limit in UTF-8 bytes, though under it in characters, sending nothing", async () => {
    const { context, answers } = aContext(PERSON_COOKIE);
    const overInBytes = 'é'.repeat(PAYLOAD_MAX_BYTES / 2 + 1);

    await expect(gatewayRouter.createCaller(context).people.contribute({ meetingId: HEADS_MEETING_ID, payload: overInBytes, idempotencyKey: 'page-1' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(answers).toEqual([]);
  });

  it('requests the mic as their own account', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await gatewayRouter.createCaller(context).people.mic({ meetingId: HEADS_MEETING_ID, change: 'request' });

    expect(answers).toEqual([{ grantId: PERSON_TOKEN, meetingId: HEADS_MEETING_ID, change: 'request' }]);
  });

  it("says why the fleet refused a mic call, in the fleet's words", async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.mic({ meetingId: HEADS_MEETING_ID, change: 'release' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'The fleet did not change the mic: You do not hold the mic',
    });
  });
});

describe("the web app's authorize pages read the request they show through the API, as anyone", () => {
  it('reads the client an authorization request is for, to show its picks', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined).context).oauth.authorization({ client_id: CURSOR_CLIENT, state: 'state-1' })).resolves.toEqual({
      clientId: CURSOR_CLIENT,
      clientName: 'Cursor',
      redirectUri: 'http://127.0.0.1:7777/callback',
    });
  });

  it('refuses a request the gateway would not serve, saying why', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined).context).oauth.authorization({ client_id: 'client-unknown' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'No client client-unknown is known' });
  });

  it('reads a waiting client by the secret its browser holds, sent beside the call, with the time it is kept', async () => {
    const context = { ...aContext(undefined).context, waitingSecret: 'secret-1' };

    await expect(gatewayRouter.createCaller(context).oauth.waiting({ waiting: 'waiting-1' })).resolves.toEqual({ kind: 'waiting', clientName: 'Cursor', expiresAt: '2026-10-28T09:00:00.000Z' });
  });

  it('tells the page to go on, to the door that says why, when the client no longer waits or the browser is another', async () => {
    const decided = gatewayRouter.createCaller({ ...aContext(undefined).context, waitingSecret: 'secret-1' });
    const other = gatewayRouter.createCaller({ ...aContext(undefined).context, waitingSecret: 'other' });
    const none = gatewayRouter.createCaller(aContext(undefined).context);

    await expect(Promise.all([decided.oauth.waiting({ waiting: 'waiting-2' }), other.oauth.waiting({ waiting: 'waiting-1' }), none.oauth.waiting({ waiting: 'waiting-1' })])).resolves.toEqual([{ kind: 'goOn' }, { kind: 'goOn' }, { kind: 'goOn' }]);
  });

  it("refuses the browser's secret in the call's input, which would travel in the address", async () => {
    const caller = gatewayRouter.createCaller(aContext(undefined).context);
    const sent = { waiting: 'waiting-1', browserSecret: 'secret-1' };

    await expect(caller.oauth.waiting(sent)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe("a page follows its fleet's request changes through the gateway's API, to read itself again", () => {
  it('keeps a quiet changes stream alive', async () => {
    const stop = new AbortController();
    const answer = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request('http://gateway.test/trpc/requests.changes', { signal: stop.signal }),
      router: gatewayRouter,
      createContext: () => aContext(PERSON_COOKIE).context,
    });
    const reader = answer.body?.getReader();
    expect(reader).toBeDefined();
    if (reader === undefined) return;
    try {
      let connected = '';
      while (!connected.includes('\n\n')) {
        const chunk: unknown = await reader.read();
        connected += new TextDecoder().decode(z.object({ value: z.instanceof(Uint8Array) }).parse(chunk).value);
      }
      const next = await Promise.race([
        reader.read().then((chunk: unknown) => new TextDecoder().decode(z.object({ value: z.instanceof(Uint8Array) }).parse(chunk).value)),
        new Promise<string>((resolve) => { setTimeout(() => { resolve(''); }, 12_000); }),
      ]);
      expect(next).toContain('event: ping');
    } finally {
      stop.abort();
      await reader.cancel();
    }
  }, 15_000);

  it('hears each change to its own fleet, and none of another fleet', async () => {
    const { context, changes } = aContext(PERSON_COOKIE);
    const stop = new AbortController();
    const followed = await gatewayRouter.createCaller(context, { signal: stop.signal }).requests.changes();
    const heard = followed[Symbol.asyncIterator]();
    const next = heard.next();
    await expect.poll(() => changes.listeners()).toBe(1);

    changes.publish({ fleetId: OTHER_FLEET_ID, topic: 'requests' });
    changes.publish({ fleetId: FLEET, topic: 'requests' });

    await expect(next).resolves.toEqual({ done: false, value: { fleetId: FLEET } });
    stop.abort();
  });

  it("hears each change to its person's inbox, and none to another person's (wake a person, #1014)", async () => {
    const { context, changes } = aContext(PERSON_COOKIE);
    const stop = new AbortController();
    const heard = (await gatewayRouter.createCaller(context, { signal: stop.signal }).requests.changes())[Symbol.asyncIterator]();
    const next = heard.next();
    await expect.poll(() => changes.listeners()).toBe(1);
    const other = { isHeard: false };
    void next.then(() => {
      other.isHeard = true;
    });

    changes.publish({ fleetId: FLEET, topic: 'inbox', shipId: 'shp_01m3tbfspe96yf1rnr4ank9dk1' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const isHeardOfAnother = other.isHeard;
    changes.publish({ fleetId: FLEET, topic: 'inbox', shipId: OWNER });

    await expect(next).resolves.toEqual({ done: false, value: { fleetId: FLEET } });
    expect(isHeardOfAnother).toBe(false);
    stop.abort();
  });

  it('stops following once the page goes', async () => {
    const { context, changes } = aContext(PERSON_COOKIE);
    const stop = new AbortController();
    const heard = (await gatewayRouter.createCaller(context, { signal: stop.signal }).requests.changes())[Symbol.asyncIterator]();
    const next = heard.next();
    await expect.poll(() => changes.listeners()).toBe(1);

    stop.abort();

    await expect(next).resolves.toMatchObject({ done: true });
    expect(changes.listeners()).toBe(0);
  });
});

describe("a person lists the requests they asked through the gateway's API (decision 0056: Your requests)", () => {
  it('answers them as the API answers To decide, its times as ISO text', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).requests.mine()).resolves.toEqual([
      {
        ...ORDERBOT_REQUEST,
        state: 'denied',
        askedAt: '2026-10-20T09:00:00.000Z',
        expiresAt: '2026-10-27T09:00:00.000Z',
        decidedBy: { kind: 'account', accountId: 'acc-pieter' },
        decidedAt: '2026-10-21T09:00:00.000Z',
      },
    ]);
  });

  it('refuses any other actor: only an account asks', async () => {
    const { context } = aContext(ARGO_COOKIE);

    await expect(gatewayRouter.createCaller(context).requests.mine()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('is refused FORBIDDEN in a fleet the gateway does not serve, before any request is read', async () => {
    const { context } = aContext(PERSON_COOKIE);
    const read = { count: 0 };
    const listMine: Context['listMine'] = (actor) => {
      read.count += 1;
      return context.listMine(actor);
    };

    const refused = gatewayRouter.createCaller({ ...context, listMine, isServed: () => Promise.resolve(false) }).requests.mine();

    await expect(refused).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'The gateway is off for this fleet' });
    expect(read.count).toBe(0);
  });
});

describe("the web app's page asks which account it shows the fleet in its address as (H5)", () => {
  const signIns = fakeSharedSignIn({ tokens: new Map([[FLEET, { ...CHARLOTTE_ACCOUNT_TOKEN, endsAt: new Date('2099-01-01T00:00:00.000Z') }]]) });
  const isServed = () => Promise.resolve(true);
  const accountInView = createAccountInView({ signIns, accountOf: createAccountOfSignIn({ signIns, argoAccounts: memoryArgoAccounts(), clock: { now: () => new Date('2026-10-21T09:00:00.000Z') } }), isServed });

  function asked(sent: { signIn?: string; fleetInView?: FleetId }, inView: { accountInView: Context['accountInView'] } = { accountInView }) {
    return gatewayRouter.createCaller({ ...aContext(undefined).context, ...sent, ...inView }).account.inView();
  }

  it('answers the account, its fleet and its scopes, never its token', async () => {
    await expect(asked({ signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET })).resolves.toEqual({ kind: 'signedIn', fleetId: FLEET, accountId: 'acc-charlotte', scopes: ['fleet:read', 'gateway:approve'] });
  });

  it('answers the fleet to go to when the page names none', async () => {
    await expect(asked({ signIn: CHARLOTTE_SIGN_IN })).resolves.toEqual({ kind: 'goTo', fleetId: OTHER_FLEET_ID });
  });

  it('answers the app to go to where the account may not open the gateway (H9)', async () => {
    await expect(asked({ signIn: CHARLOTTE_SIGN_IN, fleetInView: OTHER_FLEET_ID })).resolves.toEqual({ kind: 'elsewhere', url: CONSOLE_URL });
  });

  it('answers that the gateway is off for the fleet of an account that may open it in none, and where its account is', async () => {
    const noGateway = fakeSharedSignIn({ apps: { account: CHARLOTTE, apps: [{ app: 'account', url: ACCOUNT_URL }], fleets: [{ fleetId: FLEET, name: 'Acme', apps: [] }] } });
    const off = createAccountInView({ signIns: noGateway, accountOf: createAccountOfSignIn({ signIns: noGateway, argoAccounts: memoryArgoAccounts(), clock: { now: () => new Date() } }), isServed: () => Promise.resolve(false) });

    await expect(asked({ signIn: CHARLOTTE_SIGN_IN }, { accountInView: off })).resolves.toEqual({ kind: 'off', fleetName: 'Acme', accountUrl: ACCOUNT_URL });
  });

  it('refuses a browser with no shared sign-in, so the page signs it in', async () => {
    await expect(asked({ fleetInView: FLEET })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('says pagasae did not answer', async () => {
    const down = fakeSharedSignIn({ isAvailable: false });

    await expect(asked({ signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET }, { accountInView: createAccountInView({ signIns: down, accountOf: createAccountOfSignIn({ signIns: down, argoAccounts: memoryArgoAccounts(), clock: { now: () => new Date() } }), isServed }) })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('refuses where the gateway signs no one in to its pages', async () => {
    await expect(asked({ signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET }, { accountInView: undefined })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe("the web app's header asks which apps and fleets the account may open (H1)", () => {
  const signIns = fakeSharedSignIn({});

  function asked(sent: { signIn?: string }, apps: { accountApps: Context['accountApps'] } = { accountApps: (signIn) => signIns.apps(signIn) }) {
    return gatewayRouter.createCaller({ ...aContext(undefined).context, ...sent, ...apps }).account.apps();
  }

  it.each([
    ['with a first name', { ...CHARLOTTE, firstName: 'Élodie' }],
    ['without a first name', CHARLOTTE],
  ])('passes the account app first name through %s', async (_name, account) => {
    const signIn = fakeSharedSignIn({ apps: { account, apps: [], fleets: [] } });

    await expect(asked({ signIn: CHARLOTTE_SIGN_IN }, { accountApps: (shared) => signIn.apps(shared) })).resolves.toEqual({ account, apps: [], fleets: [] });
  });

  it('answers the account, its apps, and each fleet with its name and apps', async () => {
    await expect(asked({ signIn: CHARLOTTE_SIGN_IN })).resolves.toEqual({
      account: { id: 'acc-charlotte', email: 'charlotte@example.com' },
      apps: [{ app: 'account', url: ACCOUNT_URL }],
      fleets: [
        { id: FLEET_ID, name: 'Acme', apps: [{ app: 'console', url: CONSOLE_URL }] },
        { id: OTHER_FLEET_ID, name: 'Labs', apps: [{ app: 'console', url: CONSOLE_URL }, { app: 'gateway', url: GATEWAY_URL }] },
      ],
    });
  });

  it('refuses a browser with no shared sign-in', async () => {
    await expect(asked({})).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('says pagasae did not answer', async () => {
    await expect(asked({ signIn: CHARLOTTE_SIGN_IN }, { accountApps: (signIn) => fakeSharedSignIn({ isAvailable: false }).apps(signIn) })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('refuses where the gateway signs no one in to its pages', async () => {
    await expect(asked({ signIn: CHARLOTTE_SIGN_IN }, { accountApps: undefined })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('a call whose input is wrong is told so in a sentence', () => {
  it('names the fields that are missing or wrong, never the raw validation', async () => {
    const input = encodeURIComponent(JSON.stringify({ client_id: 1 }));
    const answer = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request(`http://gateway.test/trpc/oauth.authorization?input=${input}`),
      router: gatewayRouter,
      createContext: () => aContext(undefined).context,
    });

    const body: unknown = await answer.json();

    expect(body).toMatchObject({ error: { message: 'Check what you filled in: client_id is missing or wrong.' } });
  });
});

describe("a person's page tells the gateway's API while it is in focus (wake a person, W6)", () => {
  it('counts in focus for their person ship while it follows, and no longer once it stops', async () => {
    const { context, focused } = aContext(PERSON_COOKIE);
    const stop = new AbortController();
    const following = await gatewayRouter.createCaller(context, { signal: stop.signal }).people.focus();
    const iterator = following[Symbol.asyncIterator]();

    await iterator.next();
    const isInFocus = await focused.isAnyInFocus({ fleetId: FLEET, shipId: OWNER }, FOCUSED_AT);
    stop.abort();
    await iterator.return?.();

    expect({ isInFocus, held: focused.held }).toEqual({ isInFocus: true, held: [] });
  });

  it('refuses any other actor: only a person has a person ship', async () => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).people.focus()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe("an actor holding gateway:slack connects the fleet's Slack through the API (gateway scopes 9.1)", () => {
  /** Charlotte on the gateway's pages, holding the scopes given. */
  function asCharlotte(scopes: string[]) {
    const made = aContext(undefined);
    const signIns = fakeSharedSignIn({});
    const context: Context = {
      ...made.context,
      signIn: CHARLOTTE_SIGN_IN,
      fleetInView: FLEET,
      accountApps: (signIn) => signIns.apps(signIn),
      authenticateActor: () => Promise.resolve(ok({ fleetId: FLEET, kind: 'account' as const, accountId: 'acc-charlotte', personShipId: OWNER, accountToken: SHARED_ACCOUNT_TOKEN, scopes })),
    };
    return { caller: gatewayRouter.createCaller(context), slack: made.slack };
  }

  it("connects with the configuration token, making the gateway's bot named after the fleet as the shared sign-in states it", async () => {
    const { caller, slack } = asCharlotte(['fleet:read', 'gateway:slack']);

    await expect(caller.slack.connect({ refreshToken: 'xoxe-1-first' })).resolves.toEqual({ isGatewayBotMade: true });
    expect(slack.tooling.state.made.map(({ description }) => description.name)).toEqual(['Acme']);
    await expect(caller.slack.view()).resolves.toEqual({
      state: 'connected',
      workspace: { teamId: 'T0ACME', name: null },
      connectedBy: 'charlotte',
      connectedAt: SLACK_NOW.toISOString(),
      tokenState: 'fresh',
      gatewayBot: 'made',
      bots: [],
      canChange: true,
    });
  });

  it("exposes a ship from the ships offered, shows its bot, opens its install, and removes it", async () => {
    const { caller, slack } = asCharlotte(['gateway:slack']);
    await caller.slack.connect({ refreshToken: 'xoxe-1-first' });

    await expect(caller.slack.exposable()).resolves.toEqual([{ shipId: SLACK_SHIP, name: 'release-notes' }]);
    await expect(caller.slack.expose({ shipId: SLACK_SHIP })).resolves.toEqual({ appId: 'A02' });
    const installing = await caller.slack.install({ appId: 'A02' });
    await expect(caller.slack.view()).resolves.toMatchObject({ bots: [{ appId: 'A02', shipId: SLACK_SHIP, shipName: 'release-notes', botName: 'release-notes', state: 'waitingForInstall' }] });
    await caller.slack.remove({ appId: 'A02' });

    expect({ isShipBot: installing.url.includes('client_id=client-A02'), removed: slack.tooling.state.removed.map(({ appId }) => appId) }).toEqual({ isShipBot: true, removed: ['A02'] });
  });

  it('says a bot the gateway did not make is not found', async () => {
    const { caller } = asCharlotte(['gateway:slack']);
    await caller.slack.connect({ refreshToken: 'xoxe-1-first' });

    await expect(caller.slack.remove({ appId: 'A99' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('says Slack refused the configuration token as a bad request', async () => {
    const { caller } = asCharlotte(['gateway:slack']);

    await expect(caller.slack.connect({ refreshToken: 'xoxe-1-expired' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Slack refused the configuration token (invalid_refresh_token): copy a new one from your Slack app management page' });
  });

  it('refuses an actor without gateway:slack, showing it the page read-only', async () => {
    const { caller } = asCharlotte(['fleet:read']);

    await expect(caller.slack.connect({ refreshToken: 'xoxe-1-first' })).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Connecting Slack needs gateway:slack' });
    await expect(caller.slack.view()).resolves.toEqual({ state: 'notConnected', canChange: false });
  });

  it("answers Slack's install address for the gateway's bot, then disconnects, removing it in Slack", async () => {
    const { caller, slack } = asCharlotte(['gateway:slack']);
    await caller.slack.connect({ refreshToken: 'xoxe-1-first' });

    const installing = await caller.slack.install({});
    await caller.slack.disconnect();

    expect({ isSlackAddress: installing.url.startsWith('https://slack.com/oauth/v2/authorize?client_id=client-A01&state='), removed: slack.tooling.state.removed.map(({ appId }) => appId) }).toEqual({ isSlackAddress: true, removed: ['A01'] });
    await expect(caller.slack.view()).resolves.toEqual({ state: 'notConnected', canChange: true });
  });

  it('refuses Install while the fleet is connected to no workspace', async () => {
    await expect(asCharlotte(['gateway:slack']).caller.slack.install({})).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('Slack dropped out, as Bridge reads it', () => {
  it("says the fleet's own bot was removed in Slack, by its name, to the person signed in", async () => {
    const { context, slack } = aContext(PERSON_COOKIE);
    await slack.apps.save(aSlackApp({ fleetId: FLEET, name: 'Aeolus fleet', bot: null, removedInSlackAt: SLACK_NOW }));
    await slack.links.add(aSlackLink({ fleetId: FLEET, accountId: 'acc-charlotte', personShipId: OWNER }));

    await expect(gatewayRouter.createCaller(context).slack.droppedOut()).resolves.toEqual({ botName: 'Aeolus fleet' });
  });

  it("says nothing while the fleet's own bot is in Slack", async () => {
    const { context, slack } = aContext(PERSON_COOKIE);
    await slack.apps.save(aSlackApp({ fleetId: FLEET, bot: { token: 'xoxb-A01', userId: 'U0A01' } }));
    await slack.links.add(aSlackLink({ fleetId: FLEET, accountId: 'acc-charlotte', personShipId: OWNER }));

    await expect(gatewayRouter.createCaller(context).slack.droppedOut()).resolves.toBeNull();
  });
});

describe("a person sends a ship a message from Bridge through the gateway's API (aeolus-fleet #1547)", () => {
  it('reads who they can send a message to in Bridge as their own account', async () => {
    const { context } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.sendTo()).resolves.toEqual({ sentAs: 'charlotte', shipSummaries: {}, ships: ['builder-core', 'tracker'], shipIds: { 'builder-core': 'shp_01m3tbfspe96yf1rnr4ank9trk', tracker: 'shp_01m3tbfspe96yf1rnr4ank9h1a' } });
  });

  it('sends a ship a message from Bridge as their own account, as Markdown, once under the key the page gives', async () => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.send({ to: 'builder-gateway', payload: 'Report where you are', idempotencyKey: 'page-2' })).resolves.toEqual({ messageId: 'msg_01m5qa5j85mgd4z61d9c2k0009' });
    expect(answers).toEqual([{ grantId: PERSON_TOKEN, to: JSON.stringify({ kind: 'ship', name: 'builder-gateway' }), contentType: 'text/markdown', payload: 'Report where you are', idempotencyKey: 'page-2' }]);
  });

  it.each([
    ['an empty message', ''],
    ["a message over the fleet's payload limit in UTF-8 bytes, though under it in characters", 'é'.repeat(PAYLOAD_MAX_BYTES / 2 + 1)],
  ])('refuses %s from Bridge, sending nothing', async (_, payload) => {
    const { context, answers } = aContext(PERSON_COOKIE);

    await expect(gatewayRouter.createCaller(context).people.send({ to: 'builder-gateway', payload, idempotencyKey: 'page-2' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(answers).toEqual([]);
  });
});


describe('supplied outside OAuth clients through the API', () => {
  const approval = { requestId: 'fixed-client', name: 'crm', url: 'https://crm.example/mcp', ownerShipId: OWNER };
  it('passes an explicit supplied identity to addition without exposing it in output', async () => {
    const { context } = aContext(ARGO_COOKIE);
    const additions: unknown[] = [];
    context.addSignInServer = (input) => {
      additions.push(input);
      return Promise.resolve(ok({ name: input.name, kind: 'mcpServer', url: input.url, credentialKind: 'personSignIn', state: 'crewed', proxyShipId: null, ownerShipId: OWNER, concurrencyLimit: 4, signInScopes: null }));
    };
    const client = { source: 'fixed' as const, clientId: 'dedicated', clientSecret: 'secret', tokenEndpointAuthMethod: 'client_secret_basic' as const };
    const result = await gatewayRouter.createCaller(context).parties.approve({ ...approval, credential: { kind: 'personSignIn', client } });
    expect(additions).toMatchObject([{ client, operatorFleetId: FLEET }]);
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('passes the scopes the person adding kept on to adding the server, and answers the scopes kept (oauth-fixed-clients Q3)', async () => {
    const { context } = aContext(ARGO_COOKIE);
    const additions: unknown[] = [];
    const signInScopes = { offered: ['calendar.readonly', 'calendar.events'], kept: ['calendar.events'], issuer: 'https://accounts.google.com', isOfflineAccessAsked: true };
    context.addSignInServer = (input) => {
      additions.push(input);
      return Promise.resolve(ok({ name: input.name, kind: 'mcpServer', url: input.url, credentialKind: 'personSignIn', state: 'crewed', proxyShipId: null, ownerShipId: OWNER, concurrencyLimit: 4, signInScopes }));
    };

    const result = await gatewayRouter.createCaller(context).parties.approve({ ...approval, credential: { kind: 'personSignIn', keptScopes: ['calendar.events'] } });

    expect(additions).toMatchObject([{ keptScopes: ['calendar.events'] }]);
    expect(result).toMatchObject({ signInScopes });
  });

  it.each([
    { source: 'fixed', clientId: 'dedicated', clientSecret: null, tokenEndpointAuthMethod: 'private_key_jwt' },
    { source: 'fixed', clientId: 'dedicated', clientSecret: null, tokenEndpointAuthMethod: 'none', registrationClientUri: 'https://evil.example/client' },
    { source: 'fixed', clientId: 'dedicated', clientSecret: null, tokenEndpointAuthMethod: 'none', issuer: 'https://evil.example' },
  ])('rejects unsupported or management fields on a supplied client', async (client) => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.approve(asSent({ ...approval, credential: { kind: 'personSignIn', client } }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('shows the configured callback to a person adding a server', async () => {
    const { context } = aContext(ARGO_COOKIE);
    context.partySignIn.redirectUri = 'https://public.gateway.example/outside-parties/sign-in/done';
    await expect(gatewayRouter.createCaller(context).parties.signInConfiguration()).resolves.toEqual({ redirectUri: 'https://public.gateway.example/outside-parties/sign-in/done' });
  });
});


describe('plain gateway URL clients through the API', () => {
  const approval = { requestId: 'url-client', name: 'crm', url: 'https://crm.example/mcp', ownerShipId: OWNER };

  it('passes the explicit plain URL choice to addition', async () => {
    const { context } = aContext(ARGO_COOKIE);
    const additions: unknown[] = [];
    context.addSignInServer = (input) => {
      additions.push(input);
      return Promise.resolve(ok({ name: input.name, kind: 'mcpServer', url: input.url, credentialKind: 'personSignIn', state: 'crewed', proxyShipId: null, ownerShipId: OWNER, concurrencyLimit: 4, signInScopes: null }));
    };
    await gatewayRouter.createCaller(context).parties.approve({ ...approval, credential: { kind: 'personSignIn', client: { source: 'url', mode: 'plain' } } });
    expect(additions).toMatchObject([{ client: { source: 'url', mode: 'plain' }, operatorFleetId: FLEET }]);
  });

  it('passes the explicit metadata document choice to addition', async () => {
    const { context } = aContext(ARGO_COOKIE);
    const additions: unknown[] = [];
    context.addSignInServer = (input) => {
      additions.push(input);
      return Promise.resolve(ok({ name: input.name, kind: 'mcpServer', url: input.url, credentialKind: 'personSignIn', state: 'crewed', proxyShipId: null, ownerShipId: OWNER, concurrencyLimit: 4, signInScopes: null }));
    };
    await gatewayRouter.createCaller(context).parties.approve({ ...approval, credential: { kind: 'personSignIn', client: { source: 'url', mode: 'document' } } });
    expect(additions).toMatchObject([{ client: { source: 'url', mode: 'document' }, operatorFleetId: FLEET }]);
  });

  it('answers an unadvertised metadata document refusal with its reason', async () => {
    const { context } = aContext(ARGO_COOKIE);
    const message = 'The authorization server does not advertise client metadata document support. Choose another client option or check the service configuration.';
    context.addSignInServer = () => Promise.resolve(err({ kind: 'SIGN_IN_CHECK_FAILED', message }));
    await expect(gatewayRouter.createCaller(context).parties.approve({ ...approval, credential: { kind: 'personSignIn', client: { source: 'url', mode: 'document' } } })).rejects.toMatchObject({ message });
  });

  it.each([
    { source: 'url', mode: 'unknown' },
    { source: 'url', mode: 'document', clientId: 'https://uncontrolled.example/client' },
    { source: 'url', mode: 'plain', clientId: 'https://uncontrolled.example/client' },
    { source: 'url', mode: 'plain', clientSecret: 'secret' },
    { source: 'url', mode: 'plain', registrationAccessToken: 'management' },
  ])('rejects unavailable document mode and caller-supplied URL identity fields', async (client) => {
    await expect(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context).parties.approve(asSent({ ...approval, credential: { kind: 'personSignIn', client } }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('account removal cleanup acknowledgment', () => {
  function cleanup() {
    const { context } = aContext(ARGO_COOKIE);
    const remaining = new Set(['signIns', 'slackLink', 'accountGrants']);
    const storage = { isUnavailable: true };
    const caller = gatewayRouter.createCaller({
      ...context,
      installation: { mode: 'enabled', token: 'installation-test' },
      installationTokenSent: 'installation-test',
      endSignIns: () => { remaining.delete('signIns'); return Promise.resolve(); },
      stopSlackLink: () => {
        if (storage.isUnavailable) return Promise.reject(new Error('Slack link storage unavailable'));
        remaining.delete('slackLink');
        return Promise.resolve();
      },
      endAccountGrants: () => { remaining.delete('accountGrants'); return Promise.resolve(); },
    });
    return { caller, remaining, storage };
  }
  const account = { fleetId: FLEET, accountId: 'acc-charlotte' };

  it('refuses acknowledgment when Slack link cleanup fails', async () => {
    const { caller } = cleanup();
    await expect(caller.installation.accountDisabled(account)).rejects.toThrow('Slack link storage unavailable');
  });

  it('completes remaining cleanup on retry after a partial failure', async () => {
    const { caller, remaining, storage } = cleanup();
    await expect(caller.installation.accountDisabled(account)).rejects.toThrow();
    storage.isUnavailable = false;
    await caller.installation.accountDisabled(account);
    expect([...remaining]).toEqual([]);
  });

  it('acknowledges a repeated notification after successful cleanup', async () => {
    const { caller, storage } = cleanup();
    storage.isUnavailable = false;
    await caller.installation.accountDisabled(account);
    await expect(caller.installation.accountDisabled(account)).resolves.toEqual({});
  });

  it('refuses browser authorization when the issuer returns a token already past its allowance after cleanup', async () => {
    const clock = { now: () => new Date('2026-10-21T09:00:00.000Z') };
    const signIns = fakeSharedSignIn({ tokens: new Map([[FLEET, CHARLOTTE_ACCOUNT_TOKEN]]) });
    const accountOf = createAccountOfSignIn({ signIns, argoAccounts: memoryArgoAccounts(), clock });
    const accountInView = createAccountInView({ signIns, accountOf, isServed: () => Promise.resolve(true) });
    await accountOf({ signIn: CHARLOTTE_SIGN_IN, fleetId: FLEET });
    const caller = gatewayRouter.createCaller({
      ...aContext(undefined).context, signIn: CHARLOTTE_SIGN_IN, fleetInView: FLEET, accountInView,
      installation: { mode: 'enabled', token: 'installation-test' }, installationTokenSent: 'installation-test',
      endSignIns: createEndSignIns({ grants: memoryAccountGrants(), tokens: memoryIssuedTokens(), accountOf }),
      stopSlackLink: createStopSlackLink({ links: memorySlackLinks(), clock }),
      endAccountGrants: () => Promise.resolve(),
    });
    await caller.installation.accountDisabled(account);
    clock.now = () => new Date('2026-10-21T09:10:30.001Z');
    await expect(caller.account.inView()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});


describe('installation.connect', () => {
  const input = { requestId: 'connect-1', fleetId: FLEET_ID, shipId: QUIET_SHIP_ID, secret: 'a-secret' };
  const installation = { mode: 'enabled' as const, token: 'installation-test' };
  const result = { enabled: true as const, connected: true as const };

  it('is absent without a configured installation token', async () => {
    await expect(gatewayRouter.createCaller(aContext(undefined).context).installation.connect(input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it.each([undefined, 'wrong'])('refuses missing or wrong installation token %s', async (installationTokenSent) => {
    const caller = gatewayRouter.createCaller({ ...aContext(undefined).context, installation, installationTokenSent });
    await expect(caller.installation.connect(input)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('connects without a console actor and returns the installation answer', async () => {
    const caller = gatewayRouter.createCaller({ ...aContext(undefined).context, installation, installationTokenSent: installation.token, installationConnect: (sent) => {
      expect(sent).toEqual(input);
      return Promise.resolve(ok({ isEnabled: true, isConnected: true }));
    } });
    await expect(caller.installation.connect(input)).resolves.toEqual(result);
  });

  const refusals = [
    ['OFF', 'FORBIDDEN'], ['REQUEST_ID_USED', 'CONFLICT'], ['ALREADY_CONNECTED', 'CONFLICT'],
    ['SECRET_REFUSED', 'BAD_REQUEST'], ['OTHER_FLEET', 'BAD_REQUEST'], ['MISSING_SCOPES', 'BAD_REQUEST'],
    ['SCOPE_REFUSED', 'CONFLICT'], ['FLEET_UNAVAILABLE', 'BAD_GATEWAY'],
  ] as const;
  it.each(refusals)('maps %s to %s', async (kind, code) => {
    const caller = gatewayRouter.createCaller({ ...aContext(undefined).context, installation, installationTokenSent: installation.token, installationConnect: () => Promise.resolve(err({ kind, message: 'original refusal' })) });
    await expect(caller.installation.connect(input)).rejects.toMatchObject({ code, message: 'original refusal' });
  });

  it.each([{ ...input, secret: '' }, { ...input, unexpected: true }])('refuses invalid strict input', async (sent) => {
    const caller = gatewayRouter.createCaller({ ...aContext(undefined).context, installation, installationTokenSent: installation.token });
    await expect(caller.installation.connect(sent)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('the person API meeting controls', () => {
  const meetingId = HEADS_MEETING_ID;
  const shipId = 'shp_01m3tb1zgr5h2ffee12xnch8pp';
  const commands = [
    { call: 'leaveMeeting', input: { meetingId } },
    { call: 'rejoinMeeting', input: { meetingId } },
    { call: 'closeCall', input: { meetingId, callId: 'msg_01m5qa5j85mgd4z61d9c2k0004' } },
    { call: 'openMeeting', input: { ships: [{ name: 'charlotte' }], title: 'Weekly heads', idempotencyKey: 'open-1' } },
    { call: 'addToMeeting', input: { meetingId, ships: [{ name: 'charlotte' }] } },
    { call: 'revokeFromMeeting', input: { meetingId, shipId } },
    { call: 'transferMeeting', input: { meetingId, shipId } },
    { call: 'nameModerator', input: { meetingId, shipId } },
    { call: 'giveMic', input: { meetingId, shipId } },
    { call: 'takeMic', input: { meetingId } },
    { call: 'setMicPattern', input: { meetingId, pattern: 'fifo' } },
    { call: 'endMeeting', input: { meetingId } },
  ] as const;

  function invokeMeeting(caller: ReturnType<typeof gatewayRouter.createCaller>, { call, input }: typeof commands[number]) {
    switch (call) {
      case 'leaveMeeting': return caller.people.leaveMeeting(input);
      case 'rejoinMeeting': return caller.people.rejoinMeeting(input);
      case 'closeCall': return caller.people.closeCall(input);
      case 'openMeeting': return caller.people.openMeeting({ ...input, ships: [...input.ships] });
      case 'addToMeeting': return caller.people.addToMeeting({ ...input, ships: [...input.ships] });
      case 'revokeFromMeeting': return caller.people.revokeFromMeeting(input);
      case 'transferMeeting': return caller.people.transferMeeting(input);
      case 'nameModerator': return caller.people.nameModerator(input);
      case 'giveMic': return caller.people.giveMic(input);
      case 'takeMic': return caller.people.takeMic(input);
      case 'setMicPattern': return caller.people.setMicPattern(input);
      case 'endMeeting': return caller.people.endMeeting(input);
    }
  }

  it.each(commands)('returns the core result of $call', async (command) => {
    const { context } = aContext(PERSON_COOKIE);
    if (context.person === undefined) throw new Error('Person API is required');
    context.person.controlMeetings.change = () => Promise.resolve(ok({ meetingId }));
    await expect(invokeMeeting(gatewayRouter.createCaller(context), command)).resolves.toEqual({ meetingId });
  });

  it.each(commands)('makes $call as its authenticated person', async (command) => {
    const { context } = aContext(PERSON_COOKIE);
    const asked: unknown[] = [];
    if (context.person === undefined) throw new Error('Person API is required');
    context.person.controlMeetings.change = (sent) => { asked.push(sent); return Promise.resolve(ok({})); };
    await invokeMeeting(gatewayRouter.createCaller(context), command);
    expect(asked).toEqual([{ caller: { fleetId: FLEET_ID, signedIn: { accountToken: PERSON_TOKEN, personShipId: OWNER } }, command }]);
  });

  describe.each(['FORBIDDEN', 'NOT_FOUND', 'BAD_REQUEST', 'CONFLICT'])('core refuses with %s', (code) => {
    it.each(commands)('keeps the code and reason for $call', async (command) => {
      const { context } = aContext(PERSON_COOKIE);
      if (context.person === undefined) throw new Error('Person API is required');
      context.person.controlMeetings.change = () => Promise.resolve(err({ kind: 'MEETING_REFUSED', code, message: 'Core refuses this meeting change' }));
      await expect(invokeMeeting(gatewayRouter.createCaller(context), command)).rejects.toMatchObject({ code, message: 'Core refuses this meeting change' });
    });

    it('keeps the code and reason for a meeting page', async () => {
      const { context } = aContext(PERSON_COOKIE);
      if (context.person === undefined) throw new Error('Person API is required');
      context.person.controlMeetings.list = () => Promise.resolve(err({ kind: 'MEETING_REFUSED', code, message: 'Core refuses this meeting page' }));
      await expect(gatewayRouter.createCaller(context).people.meetings()).rejects.toMatchObject({ code, message: 'Core refuses this meeting page' });
    });
  });

  it.each(commands)('refuses $call without a person', async (command) => {
    await expect(invokeMeeting(gatewayRouter.createCaller(aContext(ARGO_COOKIE).context), command)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses closeCall without a signed-in person', async () => {
    // Given a caller with no person session.
    const caller = gatewayRouter.createCaller(aContext(undefined).context);
    // When it tries to close a call.
    const closed = caller.people.closeCall({ meetingId, callId: 'msg_01m5qa5j85mgd4z61d9c2k0004' });
    // Then the person API refuses it.
    await expect(closed).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it.each([
    { meetingId, callId: 'not-a-message' },
    { meetingId: 'not-a-meeting', callId: 'msg_01m5qa5j85mgd4z61d9c2k0004' },
    { meetingId, callId: 'msg_01m5qa5j85mgd4z61d9c2k0004', shipId },
  ])('refuses invalid closeCall input before making a change', async (input) => {
    // Given a signed-in person and invalid ids or an attempted caller override.
    const { context } = aContext(PERSON_COOKIE);
    if (context.person === undefined) throw new Error('Person API is required');
    const changes: unknown[] = [];
    context.person.controlMeetings.change = (asked) => { changes.push(asked); return Promise.resolve(ok({})); };
    // When the person tries to close the call.
    const closed = gatewayRouter.createCaller(context).people.closeCall(input);
    // Then invalid input never reaches core.
    await expect(closed).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(changes).toEqual([]);
  });

  it('allows opening without an invitee list as core does', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);
    await expect(caller.people.openMeeting({ idempotencyKey: 'open-alone' })).resolves.toEqual({});
  });

  it('allows adding without an invitee list as core does', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);
    await expect(caller.people.addToMeeting({ meetingId })).resolves.toEqual({});
  });

  it('reads twenty meetings and passes the next cursor back unchanged', async () => {
    const { context } = aContext(PERSON_COOKIE);
    const asked: unknown[] = [];
    const cursor = `o.1792832400000.${meetingId}`;
    if (context.person === undefined) throw new Error('Person API is required');
    context.person.controlMeetings = {
      change: () => Promise.resolve(ok({})),
      list: (sent) => { asked.push(sent); return Promise.resolve(ok({ items: [], nextCursor: cursor })); },
    };
    const caller = gatewayRouter.createCaller(context);
    await expect(caller.people.meetings()).resolves.toEqual({ items: [], nextCursor: cursor, personShipId: OWNER });
    await caller.people.meetings({ cursor });
    expect(asked).toEqual([
      { caller: { fleetId: FLEET_ID, signedIn: { accountToken: PERSON_TOKEN, personShipId: OWNER } }, page: { limit: 20 } },
      { caller: { fleetId: FLEET_ID, signedIn: { accountToken: PERSON_TOKEN, personShipId: OWNER } }, page: { cursor, limit: 20 } },
    ]);
    await expect(caller.people.meetings({ cursor: 'broken' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('accepts a title at the shared core limit', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);
    await expect(caller.people.openMeeting({ ships: [{ name: 'chief-of-staff' }], title: 'a'.repeat(200), idempotencyKey: 'open-1' })).resolves.toEqual({});
  });

  it('uses the shared core refusal for a title over its limit', async () => {
    const caller = gatewayRouter.createCaller(aContext(PERSON_COOKIE).context);
    await expect(caller.people.openMeeting({ ships: [{ name: 'chief-of-staff' }], title: 'a'.repeat(201), idempotencyKey: 'open-1' })).rejects.toThrow('A meeting title is at most 200 characters');
  });
});


describe('a person looks up one reachable ship for a conversation header (#390)', () => {
  const tracker = { id: 'shp_01m3tbfspe96yf1rnr4ank9h1a', name: 'tracker', description: 'Tracks issues' } as const;
  let server: Server;
  let caller: ReturnType<typeof gatewayRouter.createCaller>;
  let lookupContext: Context;
  let received: { path: string | undefined; authorization: string | undefined; body: unknown }[];
  let answer: { status: number; body: unknown };

  beforeEach(async () => {
    received = [];
    answer = { status: 200, body: tracker };
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        received.push({ path: request.url, authorization: request.headers.authorization, body });
        response.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const door = createRestFleetDoor(`http://127.0.0.1:${String(port)}`);
    const crews = memoryPersonCrews();
    await crews.save({ fleetId: FLEET, shipId: OWNER, crewToken: 'person-crew', crewedAt: FOCUSED_AT });
    const crewPersonShip = createCrewPersonShip({
      accountTokenOf: () => Promise.resolve(err({ kind: 'signedOut' })),
      connections: memoryConnectionStore(), door, crews, clock: { now: () => FOCUSED_AT },
    });
    const { context } = aContext(PERSON_COOKIE);
    const { createLookupShip } = await import('../../core/people/lookup-ship.js');
    if (context.person === undefined) throw new Error('The signed-in person context is required');
    context.person.lookupShip = createLookupShip({ crewPersonShip, crews, door: door.person });
    lookupContext = context;
    caller = gatewayRouter.createCaller(context);
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => { if (error) reject(error); else resolve(); }));
  });

  it('answers an allowed ship by name with its header description', async () => {
    // Given the person may send to tracker.
    // When their client looks up that name.
    const found = await caller.people.lookup({ name: 'tracker' });

    // Then it receives the single ship header.
    expect(found).toEqual(tracker);
  });

  it('answers the same allowed ship by id', async () => {
    // Given the person may send to tracker.
    // When their client looks up its id.
    const found = await caller.people.lookup({ id: tracker.id });

    // Then it receives the same header.
    expect(found).toEqual(tracker);
    expect(received[0]?.body).toEqual({ id: tracker.id });
  });

  it('answers null for a ship outside the person ship send reach', async () => {
    // Given core hides the requested ship from the person.
    answer.body = null;

    // When their client asks for that ship.
    const found = await caller.people.lookup({ name: 'private-ship' });

    // Then the API reveals no ship.
    expect(found).toBeNull();
  });

  it('answers null for an unknown name', async () => {
    // Given no active ship has that name.
    answer.body = null;

    // When the person looks it up.
    const found = await caller.people.lookup({ name: 'unknown' });

    // Then absence is indistinguishable from a ship outside reach.
    expect(found).toBeNull();
  });

  it('surfaces a core refusal as the API error with its message', async () => {
    // Given core refuses the person ship scope.
    answer = { status: 403, body: { code: 'FORBIDDEN', message: 'messages:send is required' } };

    // When the person looks up a ship.
    const found = caller.people.lookup({ name: 'tracker' });

    // Then core supplies the refusal, rather than a null header.
    await expect(found).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'messages:send is required' });
  });

  it('makes one ship.lookup call as the person crew and no list call', async () => {
    // Given a conversation needs only tracker at fleet scale.
    // When its header reads the ship.
    await caller.people.lookup({ name: 'tracker' });

    // Then the only core read is the bounded lookup, without a full statement.
    expect(received).toEqual([{ path: '/api/v1/ship/lookup', authorization: 'Bearer person-crew', body: { name: 'tracker' } }]);
  });

  it.each([{}, { name: 'tracker', id: tracker.id }, { name: '' }, { id: 'shp_invalid' }])('refuses a lookup without exactly one valid name or id: %j', async (input) => {
    // Given a lookup input that does not identify exactly one ship.
    // When it reaches the person API.
    const response = await fetchRequestHandler({
      endpoint: '/trpc', router: gatewayRouter, createContext: () => lookupContext,
      req: new Request(`http://gateway.example/trpc/people.lookup?input=${encodeURIComponent(JSON.stringify(input))}`),
    });

    // Then validation refuses it before any core call.
    expect(response.status).toBe(400);
    expect(received).toEqual([]);
  });
});


describe("a person adding a server reads its sign-in through the gateway's API (oauth-fixed-clients Q7)", () => {
  const GOOGLE_URL = 'https://calendarmcp.googleapis.com/mcp/v1';
  const OFFER = { issuer: 'https://accounts.google.com', isAutomaticOffered: false, hasRegistrationEndpoint: false, suppliedMethods: ['client_secret_post' as const, 'client_secret_basic' as const], isUrlOffered: false, isUrlDocumentOffered: false, fits: 'fixed' as const, scopes: ['https://www.googleapis.com/auth/calendar.readonly'], isOfflineAccessAsked: true };

  it('answers what the sign-in offers and why a chosen client does not fit, passing the choice on', async () => {
    const { context } = aContext(ARGO_COOKIE);
    const reads: unknown[] = [];
    context.readSignIn = (input) => {
      reads.push(input);
      return Promise.resolve(ok({ offer: OFFER, clientRefusal: { kind: 'methodNotStated' as const, stated: ['client_secret_post' as const, 'client_secret_basic' as const] }, clientSecretDraftId: null }));
    };
    const client = { source: 'fixed' as const, clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: null, tokenEndpointAuthMethod: 'none' as const };

    await expect(gatewayRouter.createCaller(context).parties.readSignIn({ url: GOOGLE_URL, client })).resolves.toEqual({ offer: OFFER, clientRefusal: { kind: 'methodNotStated', stated: ['client_secret_post', 'client_secret_basic'] }, clientSecretDraftId: null });
    expect(reads).toEqual([{ fleetId: FLEET, url: GOOGLE_URL, client }]);
  });

  it("answers a fitting supplied secret's draft id, never the secret (Q1)", async () => {
    const { context } = aContext(ARGO_COOKIE);
    context.readSignIn = () => Promise.resolve(ok({ offer: OFFER, clientRefusal: null, clientSecretDraftId: 'a-draft' }));

    await expect(gatewayRouter.createCaller(context).parties.readSignIn({ url: GOOGLE_URL, client: { source: 'fixed', clientId: 'client', clientSecret: 'a-secret', tokenEndpointAuthMethod: 'client_secret_post' } })).resolves.toEqual({ offer: OFFER, clientRefusal: null, clientSecretDraftId: 'a-draft' });
  });

  it("passes a secret's draft id on to adding the server, in place of the secret", async () => {
    const { context } = aContext(ARGO_COOKIE);
    const additions: unknown[] = [];
    context.addSignInServer = (input) => {
      additions.push(input);
      return Promise.resolve(ok({ name: input.name, kind: 'mcpServer', url: input.url, credentialKind: 'personSignIn', state: 'crewed', proxyShipId: null, ownerShipId: OWNER, concurrencyLimit: 4, signInScopes: null }));
    };
    const client = { source: 'fixed' as const, clientId: 'client', clientSecret: null, clientSecretDraftId: 'a-draft', tokenEndpointAuthMethod: 'client_secret_post' as const };

    await gatewayRouter.createCaller(context).parties.approve({ requestId: 'drafted', name: 'google-calendar', url: GOOGLE_URL, ownerShipId: OWNER, credential: { kind: 'personSignIn', client } });

    expect(additions).toMatchObject([{ client }]);
  });

  it.each([
    ['NO_AUTHORIZATION_SERVER', 'NOT_FOUND'],
    ['SERVER_UNREACHABLE', 'BAD_GATEWAY'],
    ['SIGN_IN_CHECK_FAILED', 'BAD_REQUEST'],
    ['OUTSIDE_PARTIES_OFF', 'PRECONDITION_FAILED'],
  ] as const)('answers %s as %s', async (kind, code) => {
    const { context } = aContext(ARGO_COOKIE);
    context.readSignIn = () => Promise.resolve(err({ kind, message: 'Refused' }));

    await expect(gatewayRouter.createCaller(context).parties.readSignIn({ url: GOOGLE_URL })).rejects.toMatchObject({ code, message: 'Refused' });
  });

  it('refuses an actor without fleet:manage', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.readSignIn({ url: GOOGLE_URL })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe("changing the scopes kept on a server's page (oauth-fixed-clients Q3)", () => {
  const SCOPES = { offered: ['calendar.readonly', 'calendar.events'], kept: ['calendar.events'], issuer: 'https://accounts.google.com', isOfflineAccessAsked: true };

  it('passes the scopes kept on in its fleet, and answers the scopes as kept', async () => {
    const { context } = aContext(ARGO_COOKIE);
    const changes: unknown[] = [];
    context.changeSignInScopes = (input) => {
      changes.push(input);
      return Promise.resolve(ok(SCOPES));
    };

    await expect(gatewayRouter.createCaller(context).parties.changeSignInScopes({ name: 'google-calendar', keptScopes: ['calendar.events'] })).resolves.toEqual(SCOPES);
    expect(changes).toEqual([{ fleetId: FLEET, name: 'google-calendar', keptScopes: ['calendar.events'] }]);
  });

  it.each([
    ['NO_SUCH_PARTY', 'NOT_FOUND'],
    ['NO_SIGN_IN', 'BAD_REQUEST'],
    ['SCOPE_NOT_OFFERED', 'BAD_REQUEST'],
    ['CONFLICT', 'CONFLICT'],
  ] as const)('answers %s as %s', async (kind, code) => {
    const { context } = aContext(ARGO_COOKIE);
    context.changeSignInScopes = () => Promise.resolve(err({ kind, message: 'Refused' }));

    await expect(gatewayRouter.createCaller(context).parties.changeSignInScopes({ name: 'google-calendar', keptScopes: [] })).rejects.toMatchObject({ code, message: 'Refused' });
  });

  it('refuses an actor without fleet:manage', async () => {
    await expect(gatewayRouter.createCaller(aContext(VIEWER_COOKIE).context).parties.changeSignInScopes({ name: 'google-calendar', keptScopes: [] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
