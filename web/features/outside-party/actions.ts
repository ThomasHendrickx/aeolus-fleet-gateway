'use server';

/**
 * One outside party's forms, as the account signed in (decision 0056):
 * changing its owner and scopes, a sign-in server's scopes kept, switching a server's tools and setting the
 * scopes a party needs, marking an A2A agent repeatable or not, signing in
 * to a server for yourself and removing that sign-in, an approver reading
 * and removing everyone's sign-ins (decision 0067), and retiring it. Each asks the API, which
 * checks the account's scopes; a refusal is said on the form.
 */
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { inFleet } from '../../lib/gateway-api/page-account';
import { refusalCodeOf, refusalMessageOf, requestApi } from '../../lib/gateway-api/page-api';
import { FLEET_FIELD, fieldOf, fieldsOf, type FormState } from '../forms/form-state';
import { OUTSIDE_PARTIES_PATH, partyPath } from '../outside-parties/paths';
import { KEPT_SCOPES_FIELD, keptScopesMessageOf } from './kept-scopes-message';
import { changesOf } from './scope-changes';
import { markedMessageOf } from './marked-message';
import { REMOVED, SIGN_IN_PARAMETER } from './own-sign-in';
import type { PersonSignIn } from './ui/everyones-sign-ins';

/** The field a party's form names it by. */
const NAME_FIELD = 'name';

export async function changeParty(_previous: FormState, form: FormData): Promise<FormState> {
  const fleetId = fieldOf(form, FLEET_FIELD);
  const name = fieldOf(form, NAME_FIELD);
  const api = await requestApi(fleetId);
  try {
    const [party, account] = await Promise.all([api.parties.get.query({ name }), api.account.inView.query()]);
    const changes = changesOf(party, { form: fieldsOf(form), scopes: account.kind === 'signedIn' ? account.scopes : [] });
    if (changes.kind === 'refused') {
      return changes;
    }
    if (changes.ownerShipId !== undefined) {
      await api.parties.changeOwner.mutate({ name, ownerShipId: changes.ownerShipId });
    }
    if (changes.grant.length > 0 || changes.revoke.length > 0) {
      await api.parties.changeScopes.mutate({ name, grant: changes.grant, revoke: changes.revoke });
    }
  } catch (error) {
    return { kind: 'refused', message: refusalMessageOf(error) };
  }
  redirect(inFleet(partyPath(name), fleetId));
}

/** Changes which scopes of a sign-in server's list each person's next sign-in asks for (decision 0067, oauth-fixed-clients Q3). */
export async function changeSignInScopes(_previous: FormState, form: FormData): Promise<FormState> {
  const name = fieldOf(form, NAME_FIELD);
  const keptScopes = fieldOf(form, KEPT_SCOPES_FIELD).split(' ').filter((scope) => scope !== '');
  const api = await requestApi(fieldOf(form, FLEET_FIELD));
  try {
    const scopes = await api.parties.changeSignInScopes.mutate({ name, keptScopes });
    revalidatePath(partyPath(name));
    return { kind: 'done', message: keptScopesMessageOf(scopes) };
  } catch (error) {
    return { kind: 'refused', message: refusalMessageOf(error) };
  }
}

/** How a change on a party's page ended (gateway scopes 4.3): kept, at the requirements' new version when it changed them, or refused with why, CONFLICT told apart for its Reload. */
export type TableOutcome = { isOk: true; version: number | null; statementRefusal: string | null } | { isOk: false; message: string; isConflict: boolean };

function refusedOutcome(error: unknown): TableOutcome {
  return { isOk: false, message: refusalMessageOf(error), isConflict: refusalCodeOf(error) === 'CONFLICT' };
}

/** Sets the scopes a party needs, its own set when sent and each tool's sent, all at once on the version the page read. */
export async function setPartyScopes(change: { fleetId: string; name: string; version: number; party?: string[]; tools: { tool: string; scopes: string[] }[] }): Promise<TableOutcome> {
  const { fleetId, ...input } = change;
  const api = await requestApi(fleetId);
  try {
    const { version, statementRefusal } = await api.parties.setScopeRequirements.mutate(input);
    revalidatePath(partyPath(input.name));
    return { isOk: true, version, statementRefusal };
  } catch (error) {
    return refusedOutcome(error);
  }
}

/** Switches the tools selected on a server's page on or off, in one change. */
export async function switchPartyTools(change: { fleetId: string; name: string; tools: string[]; isOn: boolean }): Promise<TableOutcome> {
  const { fleetId, ...input } = change;
  const api = await requestApi(fleetId);
  try {
    const { statementRefusal } = await api.parties.switchTools.mutate(input);
    revalidatePath(partyPath(input.name));
    return { isOk: true, version: null, statementRefusal };
  } catch (error) {
    return refusedOutcome(error);
  }
}

/** How an A2A agent's repeatable mark ended: as it stands now and what it means, or why the API refused it. */
export type MarkState = { kind: 'idle' } | { kind: 'marked'; isRepeatable: boolean; message: string } | { kind: 'refused'; message: string };

export async function markA2aAgent(_previous: MarkState, form: FormData): Promise<MarkState> {
  const fleetId = fieldOf(form, FLEET_FIELD);
  const name = fieldOf(form, NAME_FIELD);
  const api = await requestApi(fleetId);
  try {
    const { isRepeatable, statementRefusal } = await api.parties.markA2aAgent.mutate({ name, isRepeatable: fieldOf(form, 'isRepeatable') === 'true' });
    revalidatePath(partyPath(name));
    return { kind: 'marked', isRepeatable, message: markedMessageOf({ name, isRepeatable, statementRefusal }) };
  } catch (error) {
    return { kind: 'refused', message: refusalMessageOf(error) };
  }
}

/** A person signs in to a server where each person signs in, for themselves: their browser goes to its authorization server. */
export async function signInToParty(_previous: FormState, form: FormData): Promise<FormState> {
  const api = await requestApi(fieldOf(form, FLEET_FIELD));
  let url: string;
  try {
    ({ url } = await api.parties.startSignIn.mutate({ name: fieldOf(form, NAME_FIELD) }));
  } catch (error) {
    return { kind: 'refused', message: refusalMessageOf(error) };
  }
  redirect(url);
}

/** A person removes their own sign-in to a server: the page then says it is removed. */
export async function removeOwnSignIn(_previous: FormState, form: FormData): Promise<FormState> {
  const fleetId = fieldOf(form, FLEET_FIELD);
  const name = fieldOf(form, NAME_FIELD);
  const api = await requestApi(fleetId);
  try {
    await api.parties.removeOwnSignIn.mutate({ name });
  } catch (error) {
    return { kind: 'refused', message: refusalMessageOf(error) };
  }
  redirect(inFleet(`${partyPath(name)}?${new URLSearchParams({ [SIGN_IN_PARAMETER]: REMOVED }).toString()}`, fleetId));
}

/** How an approver's removal of a person's sign-in ended: whether the server revoked it, or why the API refused it. */
export type RemovedSignIn = { isOk: true; isRevoked: boolean } | { isOk: false; message: string };

/** An approver removes a person's sign-in to a server: revoked where the server offers it, then dropped (Q6). */
export async function removePersonSignIn(removal: { fleetId: string; name: string; personShipId: string }): Promise<RemovedSignIn> {
  const { fleetId, ...input } = removal;
  const api = await requestApi(fleetId);
  try {
    const { isRevoked } = await api.parties.removeSignIn.mutate(input);
    revalidatePath(partyPath(input.name));
    return { isOk: true, isRevoked };
  } catch (error) {
    return { isOk: false, message: refusalMessageOf(error) };
  }
}

/** The next page of everyone's sign-ins to a server, after the last person shown, or why the API refused it. */
export async function readMoreSignIns(page: { fleetId: string; name: string; after: string }): Promise<{ isOk: true; grants: PersonSignIn[]; next: string | null } | { isOk: false; message: string }> {
  const { fleetId, ...input } = page;
  const api = await requestApi(fleetId);
  try {
    return { isOk: true, ...(await api.parties.signIns.query(input)) };
  } catch (error) {
    return { isOk: false, message: refusalMessageOf(error) };
  }
}

export async function retireParty(_previous: FormState, form: FormData): Promise<FormState> {
  const fleetId = fieldOf(form, FLEET_FIELD);
  const api = await requestApi(fleetId);
  try {
    await api.parties.retire.mutate({ name: fieldOf(form, NAME_FIELD) });
  } catch (error) {
    return { kind: 'refused', message: refusalMessageOf(error) };
  }
  redirect(inFleet(OUTSIDE_PARTIES_PATH, fleetId));
}

/** Change the supplied OAuth client for this server. Only the mutation receives the submitted secret. */
export async function changeSignInClient(_previous: FormState, form: FormData): Promise<FormState> {
  const name = fieldOf(form, NAME_FIELD);
  const fleetId = fieldOf(form, FLEET_FIELD);
  const method = fieldOf(form, 'signInClientAuthMethod');
  if (method !== 'none' && method !== 'client_secret_post' && method !== 'client_secret_basic') {
    return { kind: 'refused', message: 'Choose a client authentication method.' };
  }
  const api = await requestApi(fleetId);
  try {
    await api.parties.changeSignInClient.mutate({
      name,
      clientId: fieldOf(form, 'signInClientId'),
      clientSecret: method === 'none' ? null : fieldOf(form, 'signInClientSecret'),
      tokenEndpointAuthMethod: method,
    });
  } catch (error) {
    return { kind: 'refused', message: refusalMessageOf(error) };
  }
  revalidatePath(partyPath(name));
  return { kind: 'done', message: 'The OAuth client was changed.' };
}
