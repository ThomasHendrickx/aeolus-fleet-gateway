import type { FleetId } from '@aeolus-fleet/common';

import { refuse, type DomainError } from '../shared/errors.js';
import { ok, type Result } from '../shared/result.js';
import type { SignInClientChoice } from './add-sign-in-server.js';
import { discoverSignIn, type DiscoverSignInRefusal } from './discover-sign-in.js';
import type { AuthorizationServers } from './ports.js';
import { checkClientChoice, signInOfferOf, type ClientChoiceRefusal, type SignInOffer } from './sign-in-offer.js';

export type ReadSignIn = (input: { readonly fleetId: FleetId; readonly url: string; readonly client?: SignInClientChoice }) => Promise<Result<{ offer: SignInOffer; clientRefusal: ClientChoiceRefusal | null }, DiscoverSignInRefusal | DomainError<'OUTSIDE_PARTIES_OFF'>>>;

/**
 * Use case: a person adding an outside MCP server where each person signs in
 * reads its sign-in before choosing its OAuth client (oauth-fixed-clients
 * Q7): what it offers and the client that fits, and, once they chose one,
 * why it does not fit. It keeps, registers and commissions nothing; adding
 * the server checks the same again.
 */
export function createReadSignIn(deps: { servers: AuthorizationServers; servesOutsideParties: (fleetId: FleetId) => Promise<boolean> }): ReadSignIn {
  return async ({ fleetId, url, client }) => {
    if (!(await deps.servesOutsideParties(fleetId))) {
      return refuse('OUTSIDE_PARTIES_OFF', "This fleet's outside parties are off: turn them on first");
    }
    const discovered = await discoverSignIn(deps.servers, url);
    if (!discovered.isOk) {
      return discovered;
    }
    const checked = client === undefined ? null : checkClientChoice(discovered.value, client);
    return ok({ offer: signInOfferOf(discovered.value), clientRefusal: checked === null || checked.isOk ? null : checked.error });
  };
}
