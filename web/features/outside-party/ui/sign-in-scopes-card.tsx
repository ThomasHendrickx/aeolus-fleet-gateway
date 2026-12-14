'use client';

import { useActionState } from 'react';

import { FLEET_FIELD, IDLE } from '../../forms/form-state';
import { COMPACT_CARD, TOUCH_ACTION } from '../../forms/ui/look';
import { Outcome } from '../../forms/ui/outcome';
import { SignInScopesField } from '../../forms/ui/sign-in-scopes-field';
import { SubmitButton } from '../../forms/ui/submit-button';
import { signInProviderOf } from '../../forms/sign-in-provider';
import { outsideScopeListOf } from '../../forms/outside-scopes';
import { changeSignInScopes } from '../actions';
import { KEPT_SCOPES_FIELD } from '../kept-scopes-message';

/** The scopes each person's sign-in asks for, as the server's page reads them. */
export interface PageSignInScopes {
  offered: string[];
  kept: string[];
  issuer: string;
  isOfflineAccessAsked: boolean;
}

/**
 * A sign-in server's scopes on its page (decision 0067, oauth-fixed-clients
 * Q3): a person allowed to add servers changes which of the server's list
 * each person's next sign-in asks for, Save saying at once it is on its way
 * and then what each next sign-in asks for, or why not; anyone else reads
 * the scopes kept.
 */
export function SignInScopesCard({ fleetId, party, scopes, canChange }: { fleetId: string; party: string; scopes: PageSignInScopes; canChange: boolean }) {
  const [state, action] = useActionState(changeSignInScopes, IDLE);
  const provider = signInProviderOf(scopes.issuer).name;
  if (!canChange) {
    const listed = scopes.offered.length;
    const names = outsideScopeListOf(scopes.offered).scopes.filter(({ scope }) => scopes.kept.includes(scope)).map(({ name }) => name);
    return (
      <section className={`${COMPACT_CARD} grid gap-2`} data-testid="outside-party-sign-in-scopes">
        <h2 className="text-section font-semibold">Sign-in scopes</h2>
        <p>
          {provider} asks each person to allow {scopes.kept.length} of {listed} {listed === 1 ? 'scope' : 'scopes'}
          {scopes.isOfflineAccessAsked ? ' and offline access' : null}
          {names.length === 0 ? '.' : ':'}
        </p>
        {names.length === 0 ? null : (
          <ul className="grid gap-1">
            {names.map((name) => (
              <li key={name} className="font-mono text-code break-all">
                {name}
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground">Changing them needs fleet:manage.</p>
      </section>
    );
  }
  return (
    <form action={action} className={`${COMPACT_CARD} grid gap-3`} data-testid="outside-party-sign-in-scopes">
      <h2 className="text-section font-semibold">Sign-in scopes</h2>
      <input type="hidden" name={FLEET_FIELD} value={fleetId} />
      <input type="hidden" name="name" value={party} />
      <SignInScopesField scopes={scopes.offered} kept={scopes.kept} provider={provider} isOfflineAccessAsked={scopes.isOfflineAccessAsked} name={KEPT_SCOPES_FIELD} />
      <p className="text-muted-foreground">A change asks each person from their next sign-in; a sign-in held now keeps what it allowed until then.</p>
      <Outcome state={state} testId="outside-party-sign-in-scopes-outcome" />
      <div className="flex">
        <SubmitButton pending="Saving…" testId="outside-party-sign-in-scopes-save" className={TOUCH_ACTION}>
          Save scopes
        </SubmitButton>
      </div>
    </form>
  );
}
