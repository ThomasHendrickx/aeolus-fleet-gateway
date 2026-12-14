import { Check, X } from 'lucide-react';

import type { SignInOffer } from '../next-step';
import { AUTH_METHOD_LABELS } from '../services/client-refusal';
import type { SignInProvider } from '../../forms/sign-in-provider';

/** One client the server offers, or does not, with its tag in words, never by colour alone. */
function OfferLine({ isOffered, tag, children }: { isOffered: boolean; tag: string; children: string }) {
  return (
    <li className={`flex items-start gap-2 ${isOffered ? '' : 'text-muted-foreground'}`}>
      {isOffered ? <Check aria-hidden className="mt-0.5 size-4 flex-none" /> : <X aria-hidden className="mt-0.5 size-4 flex-none" />}
      <span>{children}</span>
      <span className="ml-auto rounded-sm border border-border px-1.5 text-caption whitespace-nowrap text-muted-foreground">{tag}</span>
    </li>
  );
}

/** What the server's sign-in offers, as the gateway read it, before its OAuth client is chosen (oauth-fixed-clients Q7). */
export function SignInOffers({ offer, provider }: { offer: SignInOffer; provider: SignInProvider }) {
  const confidential = offer.suppliedMethods.filter((method) => method !== 'none');
  return (
    <div className="grid gap-1.5 rounded-md border border-border bg-muted px-3 py-2.5" data-testid="add-server-offers">
      <p className="font-semibold">What {provider.host} offers</p>
      <ul className="grid gap-1.5">
        <OfferLine isOffered={offer.isAutomaticOffered} tag={offer.isAutomaticOffered ? 'Offered' : 'Not offered'}>
          Automatic registration
        </OfferLine>
        {confidential.length === 0 ? null : (
          <OfferLine isOffered tag="Offered">
            {`A client you create in ${provider.clientPlace}: id and secret, ${confidential.map((method) => AUTH_METHOD_LABELS[method]).join(' or ')}`}
          </OfferLine>
        )}
        <OfferLine isOffered={offer.isUrlOffered} tag={offer.isUrlOffered ? 'Offered' : 'Not stated'}>
          {offer.isUrlOffered ? 'A URL as client id, public, no secret' : 'A URL as client id'}
        </OfferLine>
      </ul>
    </div>
  );
}
