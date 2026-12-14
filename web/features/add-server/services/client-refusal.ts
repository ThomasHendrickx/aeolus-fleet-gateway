/**
 * Why a chosen OAuth client does not fit the server's sign-in, as the client
 * step says it in place (oauth-fixed-clients Q7, after-client-refused): what
 * is wrong, what to do, and the field it marks. The gateway decides the
 * refusal; this only words it.
 */
import { signInProviderOf } from '../../forms/sign-in-provider';

export type AuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';

/** The gateway's refusal of a client choice, or none chosen at all. */
export type ClientRefusal =
  | { kind: 'noDynamicRegistration' | 'noFormSecretRegistration' | 'noClientId' | 'invalidGoogleClientId' | 'noClientSecret' | 'secretForPublicClient' | 'urlNotStated' | 'noChoice' }
  | { kind: 'methodNotStated'; stated: readonly AuthMethod[] };

export type RefusedField = 'source' | 'clientId' | 'authentication' | 'secret';

export interface ClientRefusalText {
  title: string;
  description: string;
  field: RefusedField;
  /** The line under the marked field, where the field itself says what to do. */
  fieldError: string | null;
}

/** Each client authentication method in the words the form shows. */
export const AUTH_METHOD_LABELS: Record<AuthMethod, string> = {
  none: 'Public (no secret)',
  client_secret_post: 'Form secret',
  client_secret_basic: 'Basic',
};

function listOf(methods: readonly AuthMethod[]): string {
  return methods.map((method) => AUTH_METHOD_LABELS[method]).join(' or ');
}

export function clientRefusalTextOf(refusal: ClientRefusal, sent: { issuer: string; method: AuthMethod | null }): ClientRefusalText {
  const provider = signInProviderOf(sent.issuer);
  switch (refusal.kind) {
    case 'methodNotStated': {
      const choose = refusal.stated.length === 1 ? 'Choose it' : 'Choose one';
      const secret = refusal.stated.includes('none') ? '' : ' and enter the secret';
      return {
        title: `${provider.name} does not accept ${AUTH_METHOD_LABELS[sent.method ?? 'none']} for this client`,
        description: `${provider.host} states ${listOf(refusal.stated)} only. ${choose}${secret}.`,
        field: 'authentication',
        fieldError: `Not stated by the server: choose ${listOf(refusal.stated)}`,
      };
    }
    case 'noClientId':
      return { title: 'Enter the client id', description: `${provider.name} shows it beside the client you created.`, field: 'clientId', fieldError: 'Enter the client id' };
    case 'invalidGoogleClientId':
      return { title: 'Check the Google client id', description: 'Copy the Web application client id from Google Cloud.', field: 'clientId', fieldError: 'The client id ends in .apps.googleusercontent.com' };
    case 'noClientSecret':
      return { title: 'Enter the client secret', description: `Form secret and Basic send a secret: ${provider.name} shows it once, when you create the client.`, field: 'secret', fieldError: 'Enter the client secret' };
    case 'secretForPublicClient':
      return { title: 'A public client takes no secret', description: 'Choose Form secret or Basic to send one.', field: 'authentication', fieldError: null };
    case 'noDynamicRegistration':
      return { title: `${provider.host} offers no automatic registration`, description: 'It has no registration endpoint. Choose Supplied client or Gateway URL.', field: 'source', fieldError: null };
    case 'noFormSecretRegistration':
      return { title: `${provider.host} cannot register a client with a form secret`, description: 'Choose Supplied client or Gateway URL.', field: 'source', fieldError: null };
    case 'urlNotStated':
      return { title: `${provider.host} does not state a public client, so a URL client id does not fit`, description: 'Choose Supplied client.', field: 'source', fieldError: null };
    case 'noChoice':
      return { title: 'Choose the OAuth client', description: 'Nothing is chosen for you: pick the one that fits this server.', field: 'source', fieldError: null };
  }
}
