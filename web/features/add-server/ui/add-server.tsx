'use client';

import { useActionState, useState } from 'react';

import { approveServer, checkServer } from '../actions';
import type { AddServerState } from '../next-step';
import { signInAsksOf } from '../services/sign-in-asks';
import { AddressStep } from './address-step';
import { ClientStep } from './client-step';
import { OwnerStep } from './owner-step';
import { SignInStep } from './sign-in-step';

/** The step an answer shows: its own, or the one it went back to. */
function shownStepOf(state: AddServerState, backTo: { id: string; step: 'address' | 'client' } | undefined): AddServerState {
  const id = state.step === 'owner' ? state.requestId : state.step === 'client' ? state.id : undefined;
  if (backTo === undefined || backTo.id !== id) {
    return state;
  }
  if (backTo.step === 'client' && state.step === 'owner' && state.offer !== undefined) {
    return { step: 'client', fields: state.fields, offer: state.offer, id: state.requestId };
  }
  return { step: 'address', fields: state.fields };
}

/**
 * Adding an outside MCP server in three steps: its address and credential,
 * the gateway's check of the tools it answers with, then its owner. A server
 * where each person signs in is not checked: Next reads its sign-in, its
 * OAuth client is chosen knowing what it offers (oauth-fixed-clients Q7),
 * then its owner, then the approver signs in to it for themselves (M1,
 * decision 0067). Each button says at once that its step is on its way.
 */
export function AddServer({ fleetId, canSwitchTools, redirectUri, urlClientsUrl }: { fleetId: string; canSwitchTools: boolean; redirectUri: string; urlClientsUrl: string }) {
  const [checked, check] = useActionState(checkServer, { step: 'address', fields: {} });
  const [approved, approve] = useActionState(approveServer, { kind: 'idle' });
  // Going back shows the step before again, with what was sent, until the next answer.
  const [backTo, setBackTo] = useState<{ id: string; step: 'address' | 'client' } | undefined>(undefined);
  const shown = shownStepOf(checked, backTo);
  return (
    <div className="grid max-w-160 gap-3">
      <h1 className="text-heading-touch font-semibold max-sm:sr-only">Add MCP server</h1>
      {approved.kind === 'added' ? (
        <SignInStep fleetId={fleetId} name={approved.name} asks={signInAsksOf(approved.signInScopes)} />
      ) : shown.step === 'address' ? (
        <AddressStep state={shown} action={check} fleetId={fleetId} />
      ) : shown.step === 'client' ? (
        <ClientStep key={shown.id} state={shown} action={check} onBack={() => { setBackTo({ id: shown.id, step: 'address' }); }} fleetId={fleetId} redirectUri={redirectUri} urlClientsUrl={urlClientsUrl} />
      ) : (
        <OwnerStep state={shown} refused={approved} action={approve} onBack={() => { setBackTo({ id: shown.requestId, step: shown.tools === null ? 'client' : 'address' }); }} fleetId={fleetId} canSwitchTools={canSwitchTools} />
      )}
    </div>
  );
}
