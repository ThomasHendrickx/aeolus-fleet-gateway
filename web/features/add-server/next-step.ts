/**
 * Next on adding a server, as the server actions answer it: the state of
 * the wizard each answer shows. A server where each person signs in has its
 * sign-in read first, then its OAuth client checked against it
 * (oauth-fixed-clients Q7). No answer carries a supplied client secret: the
 * gateway keeps it as a draft and the form holds only the draft's id (Q1).
 */
import { randomUUID } from 'node:crypto';

import type { GatewayApi } from '../../lib/gateway-api/gateway-api';
import { refusalCodeOf, refusalMessageOf } from '../../lib/gateway-api/page-api';
import { fieldOf, fieldsOf } from '../forms/form-state';
import { addedServerCredentialOf, SIGN_IN_CREDENTIAL } from '../forms/server-credential';
import type { OwnerChoice } from '../forms/ui/owner-field';
import { carriedFieldsOf } from './services/carried-fields';
import type { ClientRefusal } from './services/client-refusal';
import { CLIENT_STEP, SIGN_IN_SCOPES_FIELD } from './steps';

/** The tools a server answered the check with. */
export interface CheckedTool {
  name: string;
  description?: string | undefined;
  isReadOnly: boolean;
}

/** What a server's sign-in offers, as the gateway read it (oauth-fixed-clients Q7). */
export type SignInOffer = Awaited<ReturnType<GatewayApi['parties']['readSignIn']['mutate']>>['offer'];

/**
 * Where adding a server stands: the address step; for a server where each
 * person signs in, the client step after its sign-in was read, with what it
 * offers and why a chosen client did not fit; or the owner step after the
 * check answered its tools, with the ships its owner may be picked from. A
 * server where each person signs in has no tools before someone signs in:
 * null. The address and credential travel on in the fields, as the browser
 * sent them. Each answer has its own id, so going back from it is undone by
 * the next.
 */
export type AddServerState =
  | { step: 'address'; fields: Record<string, string>; refusal?: string; refusalDescription?: string }
  | { step: 'client'; fields: Record<string, string>; offer: SignInOffer; refusal?: ClientRefusal; message?: string; id: string }
  | { step: 'owner'; fields: Record<string, string>; tools: CheckedTool[] | null; owners: OwnerChoice[]; requestId: string; offer?: SignInOffer };

const CLIENT_SOURCES = ['automatic', 'fixed', 'url'];

/** The calls Next makes for a server where each person signs in. */
export interface SignInApi {
  parties: { readSignIn: Pick<GatewayApi['parties']['readSignIn'], 'mutate'>; ownerChoices: Pick<GatewayApi['parties']['ownerChoices'], 'query'> };
}

/** The tRPC codes a sign-in that was not found answers with: no authorization server named, or the server or its metadata did not answer. */
const NOT_FOUND_CODES = ['NOT_FOUND', 'BAD_GATEWAY'];

/** The credential the form names, as the API takes it. */
export function credentialOf(form: FormData) {
  return addedServerCredentialOf({
    credentialKind: fieldOf(form, 'credentialKind'),
    token: fieldOf(form, 'token'),
    clientId: fieldOf(form, 'clientId'),
    clientSecret: fieldOf(form, 'clientSecret'),
    issuer: fieldOf(form, 'issuer'),
    scope: fieldOf(form, 'scope'),
    signInClientSource: fieldOf(form, 'signInClientSource'),
    signInClientId: fieldOf(form, 'signInClientId'),
    signInClientSecret: fieldOf(form, 'signInClientSecret'),
    signInClientSecretDraft: fieldOf(form, 'signInClientSecretDraft'),
    signInClientAuthMethod: fieldOf(form, 'signInClientAuthMethod'),
    signInClientUrlMode: fieldOf(form, 'signInClientUrlMode'),
    // Sent only once the client step listed the scopes: before, every scope is asked.
    ...(form.has(SIGN_IN_SCOPES_FIELD) ? { signInScopes: fieldOf(form, SIGN_IN_SCOPES_FIELD) } : {}),
  });
}

function originOf(url: string): string {
  return URL.canParse(url) ? new URL(url).origin : url;
}

/** The address step again, saying why the sign-in could not be read: one not found says so, nothing added. */
function unreadSignIn(fields: Record<string, string>, error: unknown): AddServerState {
  if (NOT_FOUND_CODES.includes(refusalCodeOf(error) ?? '')) {
    return { step: 'address', fields, refusal: `No sign-in found at ${originOf(fields.url ?? '')}`, refusalDescription: 'The server named no authorization server, or its metadata did not answer. Check the address; nothing was added.' };
  }
  return { step: 'address', fields, refusal: refusalMessageOf(error) };
}

/**
 * Next on a server where each person signs in: from the address, the sign-in
 * read; from the client step, the client chosen checked against it, then the
 * owner step. A client that does not fit stays on the client step with why.
 */
export async function nextForSignIn(api: SignInApi, form: FormData): Promise<AddServerState> {
  const fields = carriedFieldsOf(fieldsOf(form), null);
  const url = fieldOf(form, 'url');
  const credential = credentialOf(form);
  const isClientStep = fieldOf(form, 'step') === CLIENT_STEP;
  const isChosen = CLIENT_SOURCES.includes(fieldOf(form, 'signInClientSource'));
  const client = isClientStep && isChosen && credential.kind === SIGN_IN_CREDENTIAL.kind ? credential.client ?? { source: 'automatic' as const } : undefined;
  let read: Awaited<ReturnType<GatewayApi['parties']['readSignIn']['mutate']>>;
  try {
    read = await api.parties.readSignIn.mutate({ url, ...(client === undefined ? {} : { client }) });
  } catch (error) {
    return unreadSignIn(fields, error);
  }
  if (!isClientStep) {
    return { step: 'client', fields, offer: read.offer, id: randomUUID() };
  }
  const refusal: ClientRefusal | null = isChosen ? read.clientRefusal : { kind: 'noChoice' };
  if (refusal !== null) {
    return { step: 'client', fields, offer: read.offer, refusal, id: randomUUID() };
  }
  try {
    const owners = await api.parties.ownerChoices.query();
    return { step: 'owner', fields: carriedFieldsOf(fields, read.clientSecretDraftId), tools: null, owners, requestId: randomUUID(), offer: read.offer };
  } catch (error) {
    return { step: 'client', fields, offer: read.offer, id: randomUUID(), message: refusalMessageOf(error) };
  }
}

