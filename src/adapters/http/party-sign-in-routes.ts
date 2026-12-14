/**
 * The door a party's authorization server sends a person back to after
 * they signed in to it for themselves (decision 0067):
 * `/outside-parties/sign-in/done`, the redirect URI every party's client was
 * registered with. It carries the browser's shared sign-in, so the sign-in
 * binds to the account that started it. The person goes on to the party's
 * page, which says how the sign-in went by its outcome in the address, and
 * the authorization server's error code where it answered one, never a text
 * the address carries.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { SHARED_SIGN_IN_COOKIE } from '../../core/account-sign-in/ports.js';
import type { CompletePartySignIn, CompletePartySignInRefusal } from '../../core/party-grants/complete-party-sign-in.js';
import type { OwnStepPartyOf } from '../../core/people/act-in-place.js';
import type { PageUrlOf } from '../../core/party-grants/tell-sign-in-needed.js';
import { cookieValueOf } from './account-sign-in-routes.js';

export const PARTY_SIGN_IN_DONE_PATH = '/outside-parties/sign-in/done';

/** The outside parties' pages of the web app (web/features/outside-parties/paths.ts names the same). */
const OUTSIDE_PARTIES_PATH = '/outside-parties';

const HTTP_FOUND = 302;

/** A party's page among the outside parties' pages: one name below them. */
const PARTY_PAGE = new RegExp(`^${OUTSIDE_PARTIES_PATH}/([^/]+)$`);

/**
 * The party of the gateway's own sign-in step (Bridge, CC14;
 * aeolus-fleet#1535): its link is a party's page at the gateway's public
 * address. Any other link has none.
 */
export function ownStepPartyOf(publicUrl: string): OwnStepPartyOf {
  const { origin } = new URL(publicUrl);
  return (href) => {
    if (!URL.canParse(href)) {
      return undefined;
    }
    const link = new URL(href);
    const party = link.origin === origin ? PARTY_PAGE.exec(link.pathname)?.[1] : undefined;
    return party === undefined ? undefined : decodeURIComponent(party);
  };
}

/** The page of an outside party in a fleet at the gateway's public address, where each person signs in to it. */
export function partyPageUrlOf(publicUrl: string): PageUrlOf {
  return (fleetId, party) => `${publicUrl}${OUTSIDE_PARTIES_PATH}/${encodeURIComponent(party)}?${new URLSearchParams({ fleet: fleetId }).toString()}`;
}

/** Recognized error codes are safe to show. A provider can return arbitrary text in its error field. */
const OAUTH_ERRORS = new Set([
  'invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type',
  'invalid_scope', 'access_denied', 'unsupported_response_type', 'server_error', 'temporarily_unavailable',
  'invalid_redirect_uri', 'redirect_uri_mismatch', 'interaction_required', 'login_required',
  'account_selection_required', 'consent_required',
]);

const backSchema = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional(), iss: z.string().optional() });

/** What the party's page says of a sign-in, by its outcome. */
const OUTCOMES = {
  SIGN_IN_FAILED: 'failed',
  NO_SUCH_PARTY: 'failed',
  NOT_SIGNED_IN: 'not-signed-in',
  TURNED_AWAY: 'turned-away',
  AUTHORIZATION_SERVER_UNREACHABLE: 'unavailable',
} as const satisfies Record<CompletePartySignInRefusal['kind'], string>;

/** The part of a logger this needs: a warning with its fields. */
interface WarningLog {
  warn(fields: Record<string, unknown>, message: string): void;
}

export function registerPartySignInRoutes(server: FastifyInstance, deps: { complete: CompletePartySignIn; log: WarningLog }): void {
  server.get(PARTY_SIGN_IN_DONE_PATH, async (request, reply) => {
    const query = backSchema.safeParse(request.query);
    const { code, state, error, iss } = query.success ? query.data : {};
    const goTo = (page: { party?: string; said: Record<string, string> }) =>
      reply
        .code(HTTP_FOUND)
        .header('location', `${OUTSIDE_PARTIES_PATH}${page.party === undefined ? '' : `/${encodeURIComponent(page.party)}`}?${new URLSearchParams(page.said).toString()}`)
        .send();
    const completed = await deps.complete({ code, state, error, iss, signIn: cookieValueOf(SHARED_SIGN_IN_COOKIE, request.headers.cookie) });
    if (completed.isOk) {
      const { fleetId, party, statementRefusal } = completed.value;
      if (statementRefusal !== null) {
        deps.log.warn({ fleetId, party, reason: statementRefusal }, "the proxy ship was not stated from a person's new grant");
      }
      return goTo({ party, said: { fleet: fleetId, 'sign-in': 'signed-in' } });
    }
    const refusal = completed.error;
    const serverError: Record<string, string> = refusal.serverError !== null && OAUTH_ERRORS.has(refusal.serverError) ? { error: refusal.serverError } : {};
    const said: Record<string, string> = { 'sign-in': OUTCOMES[refusal.kind], ...serverError };
    return refusal.at === null ? goTo({ said }) : goTo({ party: refusal.at.party, said: { fleet: refusal.at.fleetId, ...said } });
  });
}
