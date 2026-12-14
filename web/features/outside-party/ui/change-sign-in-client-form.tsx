import type { inferRouterOutputs } from '@trpc/server';

import type { GatewayRouter } from '../../../../src/adapters/trpc/router';
import { SuppliedClientFields } from '../../add-server/ui/supplied-client-fields';
import { signInProviderOf } from '../../forms/sign-in-provider';
import { ActionForm } from '../../forms/ui/action-form';
import { COMPACT_CARD } from '../../forms/ui/look';
import { changeSignInClient } from '../actions';

export type SignInClientView = NonNullable<inferRouterOutputs<GatewayRouter>['parties']['signInClient']>;

/** The existing client’s public fields are prefilled. The replacement secret starts empty. */
export function ChangeSignInClientForm({ fleetId, name, issuer, client }: { fleetId: string; name: string; issuer: string; client: SignInClientView }) {
  return (
    <section id="oauth-client" className={`${COMPACT_CARD} grid gap-3`}>
      <h2 className="text-section font-semibold">Change the client</h2>
      <p>Saving the same client id keeps everyone’s sign-ins. Saving another client id ends them and asks each person to sign in again.</p>
      <ActionForm action={changeSignInClient} fleetId={fleetId} submit={{ label: 'Save the client', pending: 'Saving the client…' }} testId="outside-party-change-client">
        <input type="hidden" name="name" value={name} />
        <SuppliedClientFields
          fields={{ signInClientId: client.clientId, signInClientAuthMethod: client.tokenEndpointAuthMethod }}
          offer={{ suppliedMethods: [client.tokenEndpointAuthMethod] }}
          provider={signInProviderOf(issuer)}
          redirectUri={client.redirectUri}
          refusal={null}
          isChanging
        />
      </ActionForm>
    </section>
  );
}
