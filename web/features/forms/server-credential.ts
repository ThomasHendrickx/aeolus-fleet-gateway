/**
 * An outside MCP server's credential, as the add, Parties and decision forms
 * take it: none for a server reached only on a private network, a static
 * bearer, or OAuth client credentials. A server being added may instead
 * have each person sign in to it for themselves (decision 0067).
 */

/** The credential kinds a form offers, with the words it shows. */
export const CREDENTIAL_KINDS = [
  { kind: 'none', label: 'No credential' },
  { kind: 'bearer', label: 'Bearer token' },
  { kind: 'clientCredentials', label: 'OAuth client credentials' },
] as const;

export type CredentialKind = (typeof CREDENTIAL_KINDS)[number]['kind'];

export type ServerCredential =
  | { kind: 'none' }
  | { kind: 'bearer'; token: string }
  | { kind: 'clientCredentials'; clientId: string; clientSecret: string; issuer: string; scope?: string };

/** The kind only adding a server offers: each person signs in with the party's chosen client (decision 0074). */
export const SIGN_IN_CREDENTIAL = { kind: 'personSignIn', label: 'Each person signs in' } as const;

/** The credential kinds the add page offers, with the words it shows. */
export const ADDED_CREDENTIAL_KINDS = [...CREDENTIAL_KINDS, SIGN_IN_CREDENTIAL] as const;

export type AddedCredentialKind = (typeof ADDED_CREDENTIAL_KINDS)[number]['kind'];

type SignInClientChoice =
  | { source: 'automatic' }
  | { source: 'url'; mode: 'plain' | 'document' }
  | { source: 'fixed'; clientId: string; clientSecret: string | null; clientSecretDraftId?: string; tokenEndpointAuthMethod: 'none' | 'client_secret_post' | 'client_secret_basic' };

/** Each person signing in: the client chosen, and the scopes kept from the server's list, every one asked when none were sent (oauth-fixed-clients Q3). */
export type AddedServerCredential = ServerCredential | { kind: typeof SIGN_IN_CREDENTIAL.kind; client?: SignInClientChoice; keptScopes?: string[] };

/** The kind a form sent, a bearer when it sent none it knows. */
export function credentialKindOf(sent: string): CredentialKind {
  return CREDENTIAL_KINDS.find(({ kind }) => kind === sent)?.kind ?? 'bearer';
}

/** The credential the fields name: only the fields of its kind are read. */
export function serverCredentialOf(fields: { credentialKind: string; token: string; clientId: string; clientSecret: string; issuer: string; scope: string }): ServerCredential {
  const kind = credentialKindOf(fields.credentialKind);
  switch (kind) {
    case 'none':
      return { kind };
    case 'bearer':
      return { kind, token: fields.token };
    case 'clientCredentials':
      return { kind, clientId: fields.clientId, clientSecret: fields.clientSecret, issuer: fields.issuer, ...(fields.scope === '' ? {} : { scope: fields.scope }) };
  }
}

/** The kind the add page sent, a bearer when it sent none it knows. */
export function addedCredentialKindOf(sent: string): AddedCredentialKind {
  return ADDED_CREDENTIAL_KINDS.find(({ kind }) => kind === sent)?.kind ?? 'bearer';
}

interface SignInFields {
  signInClientSource?: string;
  signInClientId?: string;
  signInClientSecret?: string;
  signInClientSecretDraft?: string;
  signInClientAuthMethod?: string;
  signInClientUrlMode?: string;
}

/** The credential the add page's fields name: each person signing in takes the client chosen and the scopes kept, sent apart by spaces, none before the client step lists them. */
export function addedServerCredentialOf(fields: Parameters<typeof serverCredentialOf>[0] & SignInFields & { signInScopes?: string }): AddedServerCredential {
  if (addedCredentialKindOf(fields.credentialKind) !== SIGN_IN_CREDENTIAL.kind) {
    return serverCredentialOf(fields);
  }
  const client = signInClientOf(fields);
  return {
    kind: SIGN_IN_CREDENTIAL.kind,
    ...(client === undefined ? {} : { client }),
    ...(fields.signInScopes === undefined ? {} : { keptScopes: fields.signInScopes.split(' ').filter((scope) => scope !== '') }),
  };
}

function signInClientOf(fields: SignInFields): SignInClientChoice | undefined {
  if (fields.signInClientSource === 'url') {
    return { source: 'url', mode: fields.signInClientUrlMode === 'document' ? 'document' : 'plain' };
  }
  if (fields.signInClientSource !== 'fixed') {
    return undefined;
  }
  const tokenEndpointAuthMethod = fields.signInClientAuthMethod === 'client_secret_basic' ? 'client_secret_basic' : fields.signInClientAuthMethod === 'client_secret_post' ? 'client_secret_post' : 'none';
  // The draft the gateway kept the secret in goes in the secret's place: the browser never holds the secret again (oauth-fixed-clients Q1).
  if (tokenEndpointAuthMethod !== 'none' && fields.signInClientSecretDraft !== undefined && fields.signInClientSecretDraft !== '') {
    return { source: 'fixed', clientId: fields.signInClientId ?? '', clientSecret: null, clientSecretDraftId: fields.signInClientSecretDraft, tokenEndpointAuthMethod };
  }
  return { source: 'fixed', clientId: fields.signInClientId ?? '', clientSecret: tokenEndpointAuthMethod === 'none' ? null : fields.signInClientSecret ?? '', tokenEndpointAuthMethod };
}

