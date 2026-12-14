'use client';

import { Clock } from 'lucide-react';
import { useId, useState } from 'react';

import { InlineError, Input, Label } from '@aeolus-fleet/ui';

import { INPUT, LABEL, SELECT } from '../../forms/ui/look';
import type { SignInOffer } from '../next-step';
import { AUTH_METHOD_LABELS, type AuthMethod, type ClientRefusalText } from '../services/client-refusal';
import type { SignInProvider } from '../../forms/sign-in-provider';
import { CopyField } from './copy-field';

const AUTH_METHODS: readonly string[] = Object.keys(AUTH_METHOD_LABELS);

function isAuthMethod(sent: string | undefined): sent is AuthMethod {
  return sent !== undefined && AUTH_METHODS.includes(sent);
}

/** A field's own line saying what is wrong with it, where the refusal marks it. */
function FieldError({ refusal, field, id }: { refusal: ClientRefusalText | null; field: ClientRefusalText['field']; id: string }) {
  return refusal?.field === field && refusal.fieldError !== null ? <InlineError title={refusal.fieldError} variant="field" id={id} /> : null;
}

/**
 * A client the person creates at the service (decision 0074): the callback
 * URL to register there, to copy, then the client id, its authentication and
 * its secret, which the gateway keeps and never shows again (Q1). The
 * authentication starts at the first secret method the server states. A
 * refused client shows only the redirect URI beside the fields to correct.
 */
export function SuppliedClientFields({ fields, offer, provider, redirectUri, refusal, isChanging = false }: { fields: Readonly<Record<string, string>>; offer: Pick<SignInOffer, 'suppliedMethods'>; provider: SignInProvider; redirectUri: string; refusal: ClientRefusalText | null; isChanging?: boolean }) {
  const fieldId = useId();
  const sent = fields.signInClientAuthMethod;
  const [method, setMethod] = useState<AuthMethod>(isAuthMethod(sent) ? sent : (offer.suppliedMethods.find((stated) => stated !== 'none') ?? 'none'));
  return (
    <div className="grid gap-3.5 border-t border-border pt-3.5">
      {refusal === null && !isChanging ? (
        <>
          <div className={LABEL}>
            <span>
              <b>1.</b> {provider.createStep}
            </span>
            <CopyField value={redirectUri} testId="add-server-callback-copy" />
          </div>
          <p>
            <b>2.</b> Enter what {provider.name} shows you:
          </p>
        </>
      ) : (
        // Correcting a refused client: the redirect URI to check, not the steps to create the client again (after-client-refused).
        <div className={LABEL}>
          <span>Redirect URI to register at {provider.name}</span>
          <CopyField value={redirectUri} testId="add-server-callback-copy" />
        </div>
      )}
      <Label htmlFor={fieldId + '-id'} className={LABEL}>
        <span>Client id</span>
        <Input id={fieldId + '-id'} className={INPUT} name="signInClientId" defaultValue={fields.signInClientId ?? ''} placeholder={provider.clientIdPlaceholder} required aria-invalid={refusal?.field === 'clientId'} aria-describedby={fieldId + '-id-error'} data-testid="sign-in-client-id" />
        <FieldError refusal={refusal} field="clientId" id={fieldId + '-id-error'} />
      </Label>
      <Label htmlFor={fieldId + '-method'} className={LABEL}>
        <span>Client authentication</span>
        <select id={fieldId + '-method'} className={SELECT} name="signInClientAuthMethod" value={method} onChange={(event) => { if (isAuthMethod(event.target.value)) setMethod(event.target.value); }} aria-invalid={refusal?.field === 'authentication'} aria-describedby={fieldId + '-method-error'} data-testid="sign-in-client-authentication">
          {Object.entries(AUTH_METHOD_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <FieldError refusal={refusal} field="authentication" id={fieldId + '-method-error'} />
      </Label>
      {method === 'none' ? null : (
        <Label htmlFor={fieldId + '-secret'} className={LABEL}>
          <span>Client secret</span>
          <Input id={fieldId + '-secret'} className={INPUT} type="password" name="signInClientSecret" autoComplete="off" required aria-invalid={refusal?.field === 'secret'} aria-describedby={fieldId + '-secret-help'} data-testid="sign-in-client-secret" />
          <FieldError refusal={refusal} field="secret" id={fieldId + '-secret-error'} />
          <span id={fieldId + '-secret-help'} className="text-meta text-muted-foreground">Kept on the gateway. Never shown again, never sent to a ship.</span>
        </Label>
      )}
      {provider.testingWarning === null ? null : (
        <p className="flex items-start gap-2 rounded-md border border-tone-waiting-border bg-tone-waiting-bg px-3 py-2 text-tone-waiting-fg">
          <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{provider.testingWarning}</span>
        </p>
      )}
    </div>
  );
}
