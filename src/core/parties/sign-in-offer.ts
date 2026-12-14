/**
 * What an outside server's sign-in offers its person adding it, read before
 * they choose its OAuth client (oauth-fixed-clients Q7): automatic
 * registration, a supplied client by the methods the authorization server
 * states, or a gateway URL client; and which of them fits. It picks nothing
 * for the person (decision 0074): a choice they make is checked against the
 * same sign-in, and a refused choice never switches to another.
 */
import { err, ok, type Result } from '../shared/result.js';
import type { TokenEndpointAuthMethod } from '../vault/credential.js';
import type { SignInClientChoice } from './add-sign-in-server.js';
import { isOfflineAccessAskedOf } from '../party-grants/offline-access.js';
import type { DiscoveredSignIn } from './ports.js';
import { signInScopesOf } from './sign-in-scopes.js';

/** The method the gateway registers an automatic client with (RFC 9700 2.2.2: a confidential client). */
const REGISTERED_METHOD = 'client_secret_post';

/** The method a gateway URL client signs in with: it holds no secret. */
const PUBLIC_METHOD = 'none';

const GOOGLE_CLIENT_ID = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i;

const SUPPLIED_METHODS: readonly TokenEndpointAuthMethod[] = ['none', 'client_secret_post', 'client_secret_basic'];

export type ClientSource = SignInClientChoice['source'];

export interface SignInOffer {
  readonly issuer: string;
  /** A registration endpoint, and form secret authentication to register with. */
  readonly isAutomaticOffered: boolean;
  /** A registration endpoint, so automatic registration not offered says the server cannot register a form secret client. */
  readonly hasRegistrationEndpoint: boolean;
  /** The token authentication methods the server states, of those a supplied client can use. */
  readonly suppliedMethods: readonly TokenEndpointAuthMethod[];
  /** A public client stated, as a gateway URL client is. */
  readonly isUrlOffered: boolean;
  /** Client metadata documents stated, for a URL client served as one. */
  readonly isUrlDocumentOffered: boolean;
  /** The choice that fits the server, suggested and never chosen for the person. */
  readonly fits: ClientSource;
  /** The server's list the person adding it keeps scopes from (decision 0067, oauth-fixed-clients Q3). */
  readonly scopes: readonly string[];
  /** Whether each sign-in asks for offline access by access type, as Google's (Q4). */
  readonly isOfflineAccessAsked: boolean;
}

/** Why a client choice does not fit the sign-in. */
export type ClientChoiceRefusal =
  | { readonly kind: 'noDynamicRegistration' }
  | { readonly kind: 'noFormSecretRegistration' }
  | { readonly kind: 'noClientId' }
  | { readonly kind: 'invalidGoogleClientId' }
  | { readonly kind: 'methodNotStated'; readonly stated: readonly TokenEndpointAuthMethod[] }
  | { readonly kind: 'noClientSecret' }
  | { readonly kind: 'secretForPublicClient' }
  | { readonly kind: 'urlNotStated' };

function suppliedMethodsOf(signIn: DiscoveredSignIn): TokenEndpointAuthMethod[] {
  return SUPPLIED_METHODS.filter((method) => signIn.tokenEndpointAuthMethods.includes(method));
}

/** What the sign-in offers. A URL client fits a server without registration that states client metadata documents, or only a public client, as Home Assistant; a supplied client fits any other. */
export function signInOfferOf(signIn: DiscoveredSignIn): SignInOffer {
  const suppliedMethods = suppliedMethodsOf(signIn);
  const hasRegistrationEndpoint = signIn.registrationEndpoint !== null;
  const isAutomaticOffered = hasRegistrationEndpoint && signIn.tokenEndpointAuthMethods.includes(REGISTERED_METHOD);
  const isUrlOffered = signIn.tokenEndpointAuthMethods.includes(PUBLIC_METHOD);
  const isUrlDocumentOffered = isUrlOffered && signIn.isClientIdMetadataDocumentSupported;
  const isPublicOnly = suppliedMethods.every((method) => method === PUBLIC_METHOD);
  const fits: ClientSource = isAutomaticOffered ? 'automatic' : isUrlOffered && (isUrlDocumentOffered || isPublicOnly) ? 'url' : 'fixed';
  return { issuer: signIn.issuer, isAutomaticOffered, hasRegistrationEndpoint, suppliedMethods, isUrlOffered, isUrlDocumentOffered, fits, scopes: signInScopesOf(signIn).offered, isOfflineAccessAsked: isOfflineAccessAskedOf(signIn.issuer) };
}

/** Whether the person's client choice fits the sign-in, and why not. */
export function checkClientChoice(signIn: DiscoveredSignIn, choice: SignInClientChoice): Result<undefined, ClientChoiceRefusal> {
  switch (choice.source) {
    case 'automatic':
      if (signIn.registrationEndpoint === null) {
        return err({ kind: 'noDynamicRegistration' });
      }
      return signIn.tokenEndpointAuthMethods.includes(REGISTERED_METHOD) ? ok(undefined) : err({ kind: 'noFormSecretRegistration' });
    case 'fixed': {
      if (choice.clientId.trim() === '') {
        return err({ kind: 'noClientId' });
      }
      if (!signIn.tokenEndpointAuthMethods.includes(choice.tokenEndpointAuthMethod)) {
        return err({ kind: 'methodNotStated', stated: suppliedMethodsOf(signIn) });
      }
      if (choice.tokenEndpointAuthMethod === PUBLIC_METHOD && choice.clientSecret !== null) {
        return err({ kind: 'secretForPublicClient' });
      }
      if (choice.tokenEndpointAuthMethod !== PUBLIC_METHOD && !choice.clientSecret) {
        return err({ kind: 'noClientSecret' });
      }
      if (isOfflineAccessAskedOf(signIn.issuer) && !GOOGLE_CLIENT_ID.test(choice.clientId)) {
        return err({ kind: 'invalidGoogleClientId' });
      }
      return ok(undefined);
    }
    case 'url':
      return signIn.tokenEndpointAuthMethods.includes(PUBLIC_METHOD) ? ok(undefined) : err({ kind: 'urlNotStated' });
  }
}
