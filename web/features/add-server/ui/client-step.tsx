'use client';

import { useState } from 'react';

import { FLEET_FIELD } from '../../forms/form-state';
import { BUTTONS, COMPACT_CARD, TOUCH_ACTION } from '../../forms/ui/look';
import { lastingSignInOf, SignInScopesField } from '../../forms/ui/sign-in-scopes-field';
import { SubmitButton } from '../../forms/ui/submit-button';
import type { AddServerState } from '../next-step';
import { clientRefusalTextOf, type AuthMethod } from '../services/client-refusal';
import { signInProviderOf } from '../../forms/sign-in-provider';
import { CLIENT_STEP, SIGN_IN_SCOPES_FIELD, SIGN_IN_STEPS } from '../steps';
import { ClientChoices, type ClientSource } from './client-choices';
import { Refused } from './refused';
import { SignInOffers } from './sign-in-offers';
import { Steps } from './steps';
import { SuppliedClientFields } from './supplied-client-fields';
import { UrlClientFields } from './url-client-fields';

function sourceOf(sent: string | undefined): ClientSource | null {
  return sent === 'automatic' || sent === 'fixed' || sent === 'url' ? sent : null;
}

function methodOf(sent: string | undefined): AuthMethod | null {
  return sent === 'none' || sent === 'client_secret_post' || sent === 'client_secret_basic' ? sent : null;
}

/** The scopes kept before, coming back to the client; every one listed at first. */
function keptOf(fields: Readonly<Record<string, string>>, scopes: readonly string[]): readonly string[] {
  const sent = fields[SIGN_IN_SCOPES_FIELD];
  return sent === undefined ? scopes : sent.split(' ').filter((scope) => scope !== '');
}

/**
 * The client step of a server where each person signs in
 * (oauth-fixed-clients Q7): what its sign-in offers, the OAuth client
 * choices with the fitting one suggested and none chosen for the person
 * (decision 0074), then the chosen client's fields, and the scopes kept from
 * the server's list (Q3). Next checks the choice against the sign-in and
 * says a refusal in place, keeping what was entered.
 */
export function ClientStep({ state, action, onBack, fleetId, redirectUri, urlClientsUrl }: { state: Extract<AddServerState, { step: 'client' }>; action: (form: FormData) => void; onBack: () => void; fleetId: string; redirectUri: string; urlClientsUrl: string }) {
  const { fields, offer } = state;
  const [chosen, setChosen] = useState<ClientSource | null>(sourceOf(fields.signInClientSource));
  const provider = signInProviderOf(offer.issuer);
  const refusal = state.refusal === undefined ? null : clientRefusalTextOf(state.refusal, { issuer: offer.issuer, method: methodOf(fields.signInClientAuthMethod) });
  return (
    <>
      <Steps names={SIGN_IN_STEPS} at={1} />
      <form action={action} className={`${COMPACT_CARD} grid gap-3.5`} data-testid="add-server-client">
        <input type="hidden" name={FLEET_FIELD} value={fleetId} />
        <input type="hidden" name="step" value={CLIENT_STEP} />
        <input type="hidden" name="url" value={fields.url ?? ''} />
        <input type="hidden" name="credentialKind" value={fields.credentialKind ?? ''} />
        <p className="font-mono break-all text-muted-foreground">{fields.url}</p>
        <Refused refusal={refusal?.title ?? state.message} description={refusal?.description} />
        {refusal === null ? <SignInOffers offer={offer} provider={provider} /> : null}
        <ClientChoices offer={offer} chosen={chosen} isInvalid={refusal?.field === 'source'} onChoose={setChosen} />
        {chosen === 'fixed' ? <SuppliedClientFields fields={fields} offer={offer} provider={provider} redirectUri={redirectUri} refusal={refusal} /> : null}
        {chosen === 'url' ? <UrlClientFields urlClientsUrl={urlClientsUrl} redirectUri={redirectUri} provider={provider} /> : null}
        {chosen === 'automatic' ? <p className="text-muted-foreground">The gateway registers a client of its own for this server when you add it.</p> : null}
        {offer.scopes.length === 0 ? (
          // Google is asked for offline access even where it names no scopes to keep (Q4). Any other server is asked for what it names, and may give no refresh token, so no lasting sign-in is promised.
          offer.isOfflineAccessAsked ? <p className="text-caption text-muted-foreground">{lastingSignInOf(provider.name)}</p> : <p className="text-muted-foreground">Each person is asked for what {provider.name} names. If it gives no lasting sign-in, they sign in again when theirs ends.</p>
        ) : (
          <div className="border-t border-border pt-3.5">
            <SignInScopesField scopes={offer.scopes} kept={keptOf(fields, offer.scopes)} provider={provider.name} isOfflineAccessAsked={offer.isOfflineAccessAsked} name={SIGN_IN_SCOPES_FIELD} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <SubmitButton pending="Checking the client…" testId="add-server-client-next" className={TOUCH_ACTION}>
            Next
          </SubmitButton>
          <button type="button" className={`${BUTTONS.secondary} ${TOUCH_ACTION}`} onClick={onBack} data-testid="add-server-client-back">
            Back to the address
          </button>
        </div>
      </form>
    </>
  );
}
