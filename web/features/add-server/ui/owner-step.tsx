'use client';

import { useId, useState, type ReactNode } from 'react';

import { Input, Label } from '@aeolus-fleet/ui';

import { FLEET_FIELD } from '../../forms/form-state';
import { BUTTONS, COMPACT_CARD, INPUT, LABEL } from '../../forms/ui/look';
import { OwnerField } from '../../forms/ui/owner-field';
import { SubmitButton } from '../../forms/ui/submit-button';
import type { ApproveState } from '../actions';
import type { AddServerState, SignInOffer } from '../next-step';
import { CHECKED_STEPS, SIGN_IN_SCOPES_FIELD, SIGN_IN_STEPS } from '../steps';
import { addButtonLabel, suggestedName } from '../suggested-name';
import { Refused } from './refused';
import { Steps } from './steps';
import { ToolsSection } from './tools-section';

const CONCURRENCY_LIMIT_DEFAULT = '4';

/** The credential fields, carried on from the address step to the owner step. */
const CARRIED_FIELDS = ['url', 'credentialKind', 'token', 'clientId', 'clientSecret', 'issuer', 'scope', 'signInClientSource', 'signInClientId', 'signInClientSecretDraft', 'signInClientAuthMethod', 'signInClientUrlMode', SIGN_IN_SCOPES_FIELD] as const;

/** The OAuth client chosen on the client step, as the owner step sums it up. */
function clientSummaryOf(fields: Readonly<Record<string, string>>): ReactNode {
  switch (fields.signInClientSource) {
    case 'fixed':
      return (
        <>
          Supplied: <span className="font-mono break-all">{fields.signInClientId}</span>
        </>
      );
    case 'url':
      return 'Gateway URL';
    default:
      return 'Automatic registration';
  }
}

/** What each person's sign-in asks for, summed up: the scopes kept of the server's list, and offline access where Google is asked for it (Q3, Q4); only offline access, or nothing, when the server names no scopes. */
function asksForOf(fields: Readonly<Record<string, string>>, offer: SignInOffer | undefined): string | null {
  if (offer === undefined) {
    return null;
  }
  if (offer.scopes.length === 0) {
    return offer.isOfflineAccessAsked ? 'offline access' : null;
  }
  const sent = fields[SIGN_IN_SCOPES_FIELD];
  const kept = sent === undefined ? offer.scopes.length : sent.split(' ').filter((scope) => scope !== '').length;
  return `${String(kept)} of ${String(offer.scopes.length)} scopes${offer.isOfflineAccessAsked ? ', offline access' : ''}`;
}

/**
 * The step that names the server's proxy ship and its owner, below the tools
 * the check answered. A server where each person signs in has no tools to
 * show yet: it sums up its address and the client chosen, and Add checks its
 * sign-in, saying a refusal in place.
 */
export function OwnerStep({ state, refused, action, onBack, fleetId, canSwitchTools }: { state: Extract<AddServerState, { step: 'owner' }>; refused: ApproveState; action: (form: FormData) => void; onBack: () => void; fleetId: string; canSwitchTools: boolean }) {
  const fieldId = useId();
  // A refused approval of this check shows what the browser sent, and why.
  const isRefused = refused.kind === 'refused' && refused.requestId === state.requestId;
  const fields = isRefused ? refused.fields : state.fields;
  const url = fields.url ?? '';
  const [name, setName] = useState(fields.name ?? suggestedName(url));
  const tools = state.tools;
  const asksFor = asksForOf(fields, state.offer);
  return (
    <>
      {tools === null ? <Steps names={SIGN_IN_STEPS} at={2} /> : <Steps names={CHECKED_STEPS} at={2} />}
      <form action={action} className={`${COMPACT_CARD} grid gap-3.5`} data-testid="add-server-owner">
        {tools === null ? null : <ToolsSection tools={tools} canSwitch={canSwitchTools} />}
        <h2 className="text-section font-semibold">Its owner</h2>
        <Refused refusal={isRefused ? refused.message : undefined} />
        <input type="hidden" name={FLEET_FIELD} value={fleetId} />
        <input type="hidden" name="requestId" value={state.requestId} />
        {CARRIED_FIELDS.map((field) => (
          <input key={field} type="hidden" name={field} value={fields[field] ?? ''} />
        ))}
        {tools === null ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1" data-testid="add-server-summary">
            <dt className="text-muted-foreground">Address</dt>
            <dd className="font-mono break-all">{url}</dd>
            <dt className="text-muted-foreground">OAuth client</dt>
            <dd>{clientSummaryOf(fields)}</dd>
            {asksFor === null ? null : (
              <>
                <dt className="text-muted-foreground">Asks for</dt>
                <dd>{asksFor}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="font-mono text-muted-foreground">{url}</p>
        )}
        <Label htmlFor={fieldId + '-0'} className={LABEL}>
          <span>Proxy ship&apos;s name</span>
          <Input id={fieldId + '-0'} className={INPUT} type="text" name="name" value={name} onChange={(event) => { setName(event.target.value); }} required />
        </Label>
        <OwnerField choices={state.owners} current={state.owners.find((owner) => owner.shipId === fields.ownerShipId) ?? null} help="A person ship or argo. It answers for this server." />
        <Label htmlFor={fieldId + '-1'} className={LABEL}>
          <span>Calls at once</span>
          <Input id={fieldId + '-1'} className={INPUT} type="number" name="concurrencyLimit" min={1} max={10} defaultValue={fields.concurrencyLimit ?? CONCURRENCY_LIMIT_DEFAULT} />
        </Label>
        <div className="flex gap-2">
          <SubmitButton pending="Adding…" testId="add-server-approve">
            {addButtonLabel(name)}
          </SubmitButton>
          <button type="button" className={BUTTONS.secondary} onClick={onBack}>
            {tools === null ? 'Back to the client' : 'Back to the address'}
          </button>
        </div>
      </form>
    </>
  );
}
