/**
 * The credential the gateway calls an outside MCP server or A2A agent with, kept in the
 * vault, the gateway's own database (as squadrons keeps crew tokens). The
 * server sees the gateway's credential, never the asker's: no rights travel
 * with a message.
 */
export type McpServerCredential =
  /** A server that asks for none, as one reached only on a private network: the gateway sends no Authorization header. */
  | { readonly kind: 'none' }
  | { readonly kind: 'bearer'; readonly token: string }
  | {
      readonly kind: 'clientCredentials';
      readonly clientId: string;
      readonly clientSecret: string;
      /** The authorization server's issuer: the credential goes to no other. */
      readonly issuer: string;
      /** The OAuth scope to ask the authorization server for, if the server needs one. */
      readonly scope?: string;
    };

/** The supported OAuth client authentication methods (decision 0074). */
export type TokenEndpointAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';

/**
 * How a gateway URL client id is presented (decision 0074): plain, as the
 * service's own URL convention takes it, or as a client metadata document
 * the gateway publishes at that URL.
 */
export type UrlClientMode = 'plain' | 'document';

/** One party's issuer-bound client, shared by its per-person grants (decision 0074). */
export interface SignInClient {
  readonly source: 'automatic' | 'fixed' | 'url';
  /** A gateway URL client's mode; none for any other source. */
  readonly urlMode: UrlClientMode | null;
  readonly isGatewayOwned: boolean;
  readonly tokenEndpointAuthMethod: TokenEndpointAuthMethod;
  readonly revocationEndpointAuthMethods: readonly string[];
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  /** Where a grant is revoked, when the authorization server offers it. */
  readonly revocationEndpoint: string | null;
  /** Whether the authorization server states its issuer in each authorization response (RFC 9207): a response without it is then refused. */
  readonly isIssuerInResponse: boolean;
  readonly clientId: string;
  /** None when the authorization server registered a public client. */
  readonly clientSecret: string | null;
  /** Where the client is read or deleted, and with what (RFC 7592), when the authorization server answered them; only registration answers them. */
  readonly registrationClientUri: string | null;
  readonly registrationAccessToken: string | null;
  /** The server's resource indicator (RFC 8707), as its protected resource metadata names it. */
  readonly resource: string;
  /** The outside scopes each person's sign-in asks for. */
  readonly scope: string;
  /** The server's list of scopes the person adding it kept the scope's from, to change them from on its page (decision 0067, oauth-fixed-clients Q3). */
  readonly offeredScopes: readonly string[];
}

/**
 * An outside MCP server's credential: one of the gateway's own, or, for a
 * server that takes only an OAuth sign-in, the party's client, under which
 * each person signs in for themselves (decision 0067).
 */
export type McpServerPartyCredential = McpServerCredential | { readonly kind: 'personSignIn'; readonly client: SignInClient };
