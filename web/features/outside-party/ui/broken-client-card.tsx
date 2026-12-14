import { CircleAlert } from 'lucide-react';

import { signInProviderOf } from '../../forms/sign-in-provider';
import { BUTTONS, COMPACT_CARD, TOUCH_ACTION } from '../../forms/ui/look';
import { dayAndTimeOf } from '../own-sign-in';
import type { SignInClientView } from './change-sign-in-client-form';
import { Fact } from './fact';

/** Managers can see a broken shared client and change it without discarding grants for the same client id. */
export function BrokenClientCard({ client, issuer, changeClientUrl }: { client: SignInClientView; issuer: string; changeClientUrl: string }) {
  if (client.brokenAt === null) {
    return null;
  }
  const provider = signInProviderOf(issuer);
  return (
    <section className={`${COMPACT_CARD} grid gap-6`} data-testid="outside-party-client-broken">
      <div role="alert" className="grid grid-cols-[auto_1fr] items-start gap-2 rounded-md border border-tone-attention-border bg-tone-attention-bg p-3 text-tone-attention-fg">
        <CircleAlert aria-hidden="true" className="mt-1 size-4" />
        <div className="grid gap-1">
          <h2 className="font-semibold">The OAuth client stopped working</h2>
          <p className="text-caption">{provider.name} answered invalid_client when the gateway refreshed a sign-in on {dayAndTimeOf(client.brokenAt)}. The client may have been deleted or its secret changed. Calls are refused until the client is changed. Keeping the same client id keeps the sign-ins.</p>
        </div>
      </div>
      <dl className="grid gap-1 text-caption">
        <Fact label="OAuth client" isCompact><span className="break-all font-mono">{client.clientId}</span></Fact>
        <Fact label="Sign-ins" isCompact>{client.waiting} {client.waiting === 1 ? 'person' : 'people'}, waiting on the client</Fact>
      </dl>
      <div className="flex">
        <a href={changeClientUrl} className={`${BUTTONS.primary} ${TOUCH_ACTION}`}>Change the client</a>
      </div>
    </section>
  );
}
