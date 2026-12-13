'use client';

import { useActionState } from 'react';

import { FLEET_FIELD, IDLE } from '../../forms/form-state';
import { ArrowUpRight } from 'lucide-react';

import { BUTTONS, COMPACT_CARD, TOUCH_ACTION } from '../../forms/ui/look';
import { Outcome } from '../../forms/ui/outcome';
import { SubmitButton } from '../../forms/ui/submit-button';
import { inFleet } from '../../../lib/gateway-api/page-account';
import { partyPath } from '../../outside-parties/paths';
import { signInToParty } from '../../outside-party/actions';
import type { SignInAsks } from '../services/sign-in-asks';
import { SIGN_IN_STEPS } from '../steps';
import { Steps } from './steps';

function askedOf({ provider, scopeCount, isOfflineAccessAsked }: SignInAsks): string | null {
  const asked = [...(scopeCount === 0 ? [] : [scopeCount === 1 ? '1 scope' : `${String(scopeCount)} scopes`]), ...(isOfflineAccessAsked ? ['offline access'] : [])];
  return asked.length === 0 ? null : `${provider} asks you to allow ${asked.join(' and ')}.`;
}

/**
 * The last step of adding a server where each person signs in: the
 * approver signs in to it for themselves, and their sign-in reads its tools
 * (Q15), told what the service asks them to allow. Later goes to its page,
 * where they sign in when they choose.
 */
export function SignInStep({ fleetId, name, asks }: { fleetId: string; name: string; asks: SignInAsks | null }) {
  const [refused, signIn] = useActionState(signInToParty, IDLE);
  const asked = asks === null ? null : askedOf(asks);
  return (
    <>
      <Steps names={SIGN_IN_STEPS} at={3} />
      <form action={signIn} className={`${COMPACT_CARD} grid gap-3.5`} data-testid="add-server-sign-in">
        <Outcome state={{ kind: 'done', message: `${name} is added.` }} />
        <Outcome state={refused} />
        <input type="hidden" name={FLEET_FIELD} value={fleetId} />
        <input type="hidden" name="name" value={name} />
        <p>
          Sign in to {name} for yourself.{asked === null ? null : ` ${asked}`} Its tools show after the first sign-in.
        </p>
        <div className="flex flex-wrap gap-2">
          <SubmitButton pending={`Opening ${name}…`} testId="add-server-sign-in-start" className={TOUCH_ACTION}>
            Sign in to {name}
            <ArrowUpRight aria-hidden className="size-4" />
          </SubmitButton>
          <a href={inFleet(partyPath(name), fleetId)} className={`${BUTTONS.secondary} ${TOUCH_ACTION}`} data-testid="add-server-sign-in-later">
            Later
          </a>
        </div>
      </form>
    </>
  );
}
