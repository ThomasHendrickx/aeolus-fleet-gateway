'use server';

/**
 * Adding an outside MCP server (design B, screen 7; flow F10), as the
 * account signed in: the gateway's check of the tools it answers with,
 * which keeps nothing, then approving it with its owner. A server where each
 * person signs in is not checked before: approving it checks its sign-in
 * (M1, decision 0067). Each step asks the API, which checks the account
 * holds fleet:manage.
 */
import { randomUUID } from 'node:crypto';

import { idSchema } from '@aeolus-fleet/common';
import { redirect } from 'next/navigation';

import { inFleet } from '../../lib/gateway-api/page-account';
import type { GatewayApi } from '../../lib/gateway-api/gateway-api';
import { refusalCodeOf, refusalMessageOf, requestApi } from '../../lib/gateway-api/page-api';
import { FLEET_FIELD, fieldOf, fieldsOf } from '../forms/form-state';
import { addedServerCredentialOf, SIGN_IN_CREDENTIAL } from '../forms/server-credential';
import type { OwnerChoice } from '../forms/ui/owner-field';
import { partyPath } from '../outside-parties/paths';
import { carriedFieldsOf } from './services/carried-fields';
import type { ClientRefusal } from './services/client-refusal';
import { CLIENT_STEP } from './steps';
import { toolChoiceOf } from './tool-choice';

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

/** The tRPC codes a sign-in that was not found answers with: no authorization server named, or the server or its metadata did not answer. */
const NOT_FOUND_CODES = ['NOT_FOUND', 'BAD_GATEWAY'];

function credentialOf(form: FormData) {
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
    signInClientSecretSeal: fieldOf(form, 'signInClientSecretSeal'),
    signInClientAuthMethod: fieldOf(form, 'signInClientAuthMethod'),
    signInClientUrlMode: fieldOf(form, 'signInClientUrlMode'),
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
async function nextForSignIn(api: GatewayApi, form: FormData): Promise<AddServerState> {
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
    return { step: 'owner', fields: carriedFieldsOf(fields, read.clientSecretSeal), tools: null, owners, requestId: randomUUID(), offer: read.offer };
  } catch (error) {
    return { step: 'client', fields, offer: read.offer, id: randomUUID(), message: refusalMessageOf(error) };
  }
}

export async function checkServer(_previous: AddServerState, form: FormData): Promise<AddServerState> {
  const fields = fieldsOf(form);
  const api = await requestApi(fieldOf(form, FLEET_FIELD));
  const credential = credentialOf(form);
  if (credential.kind === SIGN_IN_CREDENTIAL.kind) {
    return nextForSignIn(api, form);
  }
  try {
    const tools = (await api.parties.check.mutate({ url: fieldOf(form, 'url'), credential })).tools;
    const owners = await api.parties.ownerChoices.query();
    return { step: 'owner', fields, tools, owners, requestId: randomUUID() };
  } catch (error) {
    return { step: 'address', fields, refusal: refusalMessageOf(error) };
  }
}

/**
 * An approval refused, for the owner step of the check it came from, with
 * what the browser sent; or a server where each person signs in added, whose
 * approver signs in next (Q15). Any other server added goes to its page.
 */
export type ApproveState = { kind: 'idle' } | { kind: 'refused'; requestId: string; fields: Record<string, string>; message: string } | { kind: 'added'; name: string };

export async function approveServer(_previous: ApproveState, form: FormData): Promise<ApproveState> {
  const fleetId = fieldOf(form, FLEET_FIELD);
  const fields = fieldsOf(form);
  const requestId = fieldOf(form, 'requestId');
  const ownerShipId = idSchema('ship').safeParse(fieldOf(form, 'ownerShipId').trim());
  if (!ownerShipId.success) {
    return { kind: 'refused', requestId, fields, message: "The owner's ship id is not a ship id (shp_...)" };
  }
  const api = await requestApi(fleetId);
  const credential = credentialOf(form);
  let name: string;
  try {
    const approved = await api.parties.approve.mutate({
      requestId,
      name: fieldOf(form, 'name'),
      url: fieldOf(form, 'url'),
      credential,
      ownerShipId: ownerShipId.data,
      concurrencyLimit: Number(fieldOf(form, 'concurrencyLimit')),
      tools: toolChoiceOf(form),
    });
    name = approved.name;
  } catch (error) {
    return { kind: 'refused', requestId, fields, message: refusalMessageOf(error) };
  }
  if (credential.kind === SIGN_IN_CREDENTIAL.kind) {
    return { kind: 'added', name };
  }
  redirect(inFleet(partyPath(name), fleetId));
}
