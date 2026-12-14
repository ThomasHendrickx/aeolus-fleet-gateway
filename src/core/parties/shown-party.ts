import type { ShipId } from '@aeolus-fleet/common';

import type { McpServerCredential, McpServerPartyCredential, SignInClient } from '../vault/credential.js';
import { isOfflineAccessAskedOf } from '../party-grants/offline-access.js';
import type { Party, PartyState } from './party.js';
import { storedSignInScopesOf } from './sign-in-scopes.js';

interface ShownPartyBase {
  name: string;
  state: PartyState;
  proxyShipId: ShipId | null;
}

/** A sign-in server's scopes (decision 0067, oauth-fixed-clients Q3, Q4): the server's list, those kept from it, the issuer that asks for them, and whether Google is asked for offline access. */
export interface ShownSignInScopes {
  offered: string[];
  kept: string[];
  issuer: string;
  isOfflineAccessAsked: boolean;
}

/** A party as the gateway keeps it, for any actor to read: never its credential, secret or crew token. */
export type ShownParty =
  | (ShownPartyBase & { kind: 'mcpServer'; url: string; credentialKind: McpServerPartyCredential['kind']; concurrencyLimit: number; signInScopes: ShownSignInScopes | null })
  | (ShownPartyBase & { kind: 'mcpClient'; clientId: string })
  | (ShownPartyBase & { kind: 'a2aClient' })
  | (ShownPartyBase & { kind: 'a2aAgent'; cardUrl: string; credentialKind: McpServerCredential['kind']; concurrencyLimit: number; isRepeatable: boolean });

/**
 * What the fleet holds for a party's proxy ship (decision 0056): its name,
 * owner and scopes; none while it has no proxy ship, or the fleet does not
 * answer, and only its name outside the actor's read reach.
 */
export interface FromFleet {
  proxyShipName: string | null;
  ownerShipId: ShipId | null;
  ownerName: string | null;
  scopes: string[] | null;
}

/** A party with its proxy ship's name, owner and scopes, read from the fleet. */
export type ListedParty = ShownParty & FromFleet;

export function shownSignInScopesOf(client: SignInClient): ShownSignInScopes {
  const { offered, kept } = storedSignInScopesOf(client);
  return { offered: [...offered], kept: [...kept], issuer: client.issuer, isOfflineAccessAsked: isOfflineAccessAskedOf(client.issuer) };
}

export function shownPartyOf(party: Party): ShownParty {
  const { name, state, proxyShipId } = party;
  switch (party.kind) {
    case 'mcpServer':
      return { name, kind: party.kind, url: party.url, credentialKind: party.credential.kind, concurrencyLimit: party.concurrencyLimit, signInScopes: party.credential.kind === 'personSignIn' ? shownSignInScopesOf(party.credential.client) : null, state, proxyShipId };
    case 'mcpClient':
      return { name, kind: party.kind, clientId: party.clientId, state, proxyShipId };
    case 'a2aClient':
      return { name, kind: party.kind, state, proxyShipId };
    case 'a2aAgent':
      return { name, kind: party.kind, cardUrl: party.cardUrl, credentialKind: party.credential.kind, concurrencyLimit: party.concurrencyLimit, isRepeatable: party.isRepeatable, state, proxyShipId };
  }
}
