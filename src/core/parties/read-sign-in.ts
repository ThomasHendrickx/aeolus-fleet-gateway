import type { FleetId } from '@aeolus-fleet/common';

import type { Clock } from '../shared/clock.js';
import { refuse, type DomainError } from '../shared/errors.js';
import { ok, type Result } from '../shared/result.js';
import type { SignInClientChoice } from './add-sign-in-server.js';
import { discoverSignIn, type DiscoverSignInRefusal } from './discover-sign-in.js';
import type { AuthorizationServers, ClientSecretSeals } from './ports.js';
import { checkClientChoice, signInOfferOf, type ClientChoiceRefusal, type SignInOffer } from './sign-in-offer.js';

/** How long a sealed client secret waits for the server to be added: the owner step, with time to spare. */
const SEALED_SECRET_LIFETIME_MS = 30 * 60 * 1000;

export type ReadSignIn = (input: { readonly fleetId: FleetId; readonly url: string; readonly client?: SignInClientChoice }) => Promise<Result<{ offer: SignInOffer; clientRefusal: ClientChoiceRefusal | null; clientSecretSeal: string | null }, DiscoverSignInRefusal | DomainError<'OUTSIDE_PARTIES_OFF'>>>;

/**
 * Use case: a person adding an outside MCP server where each person signs in
 * reads its sign-in before choosing its OAuth client (oauth-fixed-clients
 * Q7): what it offers and the client that fits, and, once they chose one,
 * why it does not fit. It keeps, registers and commissions nothing; adding
 * the server checks the same again. A supplied client's secret that fits is
 * answered only sealed, for adding the server: never answered back (Q1).
 */
export function createReadSignIn(deps: { servers: AuthorizationServers; servesOutsideParties: (fleetId: FleetId) => Promise<boolean>; seals: ClientSecretSeals; clock: Clock }): ReadSignIn {
  return async ({ fleetId, url, client }) => {
    if (!(await deps.servesOutsideParties(fleetId))) {
      return refuse('OUTSIDE_PARTIES_OFF', "This fleet's outside parties are off: turn them on first");
    }
    const discovered = await discoverSignIn(deps.servers, url);
    if (!discovered.isOk) {
      return discovered;
    }
    const checked = client === undefined ? null : checkClientChoice(discovered.value, client);
    const clientRefusal = checked === null || checked.isOk ? null : checked.error;
    const secret = clientRefusal === null && client?.source === 'fixed' ? client.clientSecret : null;
    const clientSecretSeal =
      client?.source === 'fixed' && secret !== null && secret !== ''
        ? deps.seals.seal({ fleetId, url, clientId: client.clientId, clientSecret: secret, expiresAt: new Date(deps.clock.now().getTime() + SEALED_SECRET_LIFETIME_MS) })
        : null;
    return ok({ offer: signInOfferOf(discovered.value), clientRefusal, clientSecretSeal });
  };
}
