'use client';

import { useId, useState } from 'react';

import { Input, Label } from '@aeolus-fleet/ui';

import { FLEET_FIELD } from '../../forms/form-state';
import { addedCredentialKindOf, SIGN_IN_CREDENTIAL } from '../../forms/server-credential';
import { CredentialFields } from '../../forms/ui/credential-fields';
import { COMPACT_CARD, INPUT, LABEL } from '../../forms/ui/look';
import { SubmitButton } from '../../forms/ui/submit-button';
import { stepsOf } from '../steps';
import { Refused } from './refused';
import { Steps } from './steps';

/**
 * The first step: the server's address and its credential, with the check's
 * refusal where it was refused. A server where each person signs in goes on
 * with Next, which reads its sign-in for the client step
 * (oauth-fixed-clients Q7); any other is checked first.
 */
export function AddressStep({ state, action, fleetId }: { state: { fields: Readonly<Record<string, string>>; refusal?: string | undefined; refusalDescription?: string | undefined }; action: (form: FormData) => void; fleetId: string }) {
  const fieldId = useId();
  const [kind, setKind] = useState(addedCredentialKindOf(state.fields.credentialKind ?? ''));
  const isSignIn = kind === SIGN_IN_CREDENTIAL.kind;
  return (
    <>
      <Steps names={stepsOf(kind)} at={0} />
      <form action={action} className={`${COMPACT_CARD} grid gap-3.5`} data-testid="add-server-address">
        <input type="hidden" name={FLEET_FIELD} value={fleetId} />
        <Refused refusal={state.refusal} description={state.refusalDescription} />
        <Label htmlFor={fieldId + '-0'} className={LABEL}>
          <span>Streamable HTTP address</span>
          <Input id={fieldId + '-0'} className={INPUT} type="url" name="url" defaultValue={state.fields.url ?? ''} placeholder="https://mcp.example.com/mcp" required />
        </Label>
        <CredentialFields legend="The server's credential" fields={state.fields} noneHelp="The gateway sends no credential: for a server reached only on a private network." canEachPersonSignIn onKindChange={setKind}>
          {/* Said before Next reads the sign-in; a refusal says what happened instead. */}
          {isSignIn && state.refusal === undefined ? <p className="text-muted-foreground">Next reads what the server&apos;s sign-in offers, so you choose its OAuth client knowing what fits. Nothing is added yet.</p> : null}
        </CredentialFields>
        <div>
          <SubmitButton pending={isSignIn ? 'Reading the sign-in…' : 'Checking the server…'} testId="add-server-check">
            {isSignIn ? 'Next' : 'Check the server'}
          </SubmitButton>
        </div>
      </form>
    </>
  );
}
