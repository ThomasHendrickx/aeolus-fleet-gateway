import type { SignInOffer } from '../next-step';

export type ClientSource = SignInOffer['fits'];

const CHOICES: readonly { source: ClientSource; name: string; help: string }[] = [
  { source: 'automatic', name: 'Automatic registration', help: 'The gateway registers a client of its own at the service.' },
  { source: 'fixed', name: 'Supplied client', help: 'A client you create at the service, with its id and secret.' },
  { source: 'url', name: 'Gateway URL', help: "The gateway makes a URL that is this server's client id. No secret." },
];

/** Why automatic registration is not offered, as the server's sign-in says it. */
function notOfferedOf(offer: SignInOffer): string {
  return offer.hasRegistrationEndpoint ? 'Not offered by this server: it cannot register a client with a form secret.' : 'Not offered by this server: it has no registration endpoint.';
}

/**
 * The OAuth client choices, the one that fits the server suggested and none
 * chosen for the person (decision 0074). Automatic registration cannot be
 * chosen where the server does not offer it.
 */
export function ClientChoices({ offer, chosen, isInvalid, onChoose }: { offer: SignInOffer; chosen: ClientSource | null; isInvalid: boolean; onChoose: (source: ClientSource) => void }) {
  return (
    <fieldset className="grid gap-2" aria-invalid={isInvalid}>
      <legend className="mb-2 font-medium">OAuth client</legend>
      {CHOICES.map(({ source, name, help }) => {
        const isOff = source === 'automatic' && !offer.isAutomaticOffered;
        const isOn = chosen === source;
        return (
          <label
            key={source}
            className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 ${isOn ? 'border-ring bg-highlight' : isOff ? 'border-border bg-muted text-muted-foreground' : isInvalid ? 'border-destructive' : 'border-border'} ${isOff ? '' : 'cursor-pointer'}`}
          >
            <input type="radio" className="mt-1 size-4 flex-none accent-primary" name="signInClientSource" value={source} checked={isOn} disabled={isOff} required onChange={() => { onChoose(source); }} data-testid={`add-server-client-${source}`} />
            <span>
              <span className="font-medium">{name}</span>
              {offer.fits === source ? <span className="ml-1.5 rounded-sm border border-tone-active-border bg-tone-active-bg px-1.5 text-caption text-tone-active-fg">Fits this server</span> : null}
              <span className="block text-meta text-muted-foreground">{isOff ? notOfferedOf(offer) : help}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
