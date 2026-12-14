'use client';

import { ArrowUpRight } from 'lucide-react';
import { useActionState } from 'react';

import { FLEET_FIELD, IDLE } from '../../forms/form-state';
import { TOUCH_ACTION, type ButtonKind } from '../../forms/ui/look';
import { Outcome } from '../../forms/ui/outcome';
import { SubmitButton } from '../../forms/ui/submit-button';
import { removeOwnSignIn, signInToParty } from '../actions';

function PartyFields({ fleetId, party }: { fleetId: string; party: string }) {
  return (
    <>
      <input type="hidden" name={FLEET_FIELD} value={fleetId} />
      <input type="hidden" name="name" value={party} />
    </>
  );
}

/** Sign in, or Sign in again: the browser goes to the server's authorization server. A refusal is said in place. */
export function SignInForm({ fleetId, party, label, kind, isTouchAction = false, hasExternalIcon = false }: { fleetId: string; party: string; label: string; kind: ButtonKind; isTouchAction?: boolean; hasExternalIcon?: boolean }) {
  const [refused, signIn] = useActionState(signInToParty, IDLE);
  return (
    <form action={signIn} className={isTouchAction ? "grid gap-2 max-sm:flex-1" : "grid gap-2"}>
      <Outcome state={refused} />
      <PartyFields fleetId={fleetId} party={party} />
      <div>
        <SubmitButton className={isTouchAction ? `${TOUCH_ACTION} max-sm:w-full` : undefined} kind={kind} pending={`Opening ${party}…`} testId="outside-party-sign-in-start">
          {label}
          {hasExternalIcon ? <ArrowUpRight aria-hidden="true" className="size-4" /> : null}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Remove: your sign-in is revoked where the server offers it, then dropped. A refusal is said in place. */
export function RemoveSignInForm({ fleetId, party }: { fleetId: string; party: string }) {
  const [refused, remove] = useActionState(removeOwnSignIn, IDLE);
  return (
    <form action={remove} className="grid gap-2">
      <Outcome state={refused} />
      <PartyFields fleetId={fleetId} party={party} />
      <div>
        <SubmitButton kind="secondary" pending="Removing…" testId="outside-party-sign-in-remove">
          Remove
        </SubmitButton>
      </div>
    </form>
  );
}
