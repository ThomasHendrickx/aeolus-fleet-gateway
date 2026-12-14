import { LABEL } from '../../forms/ui/look';
import type { SignInProvider } from '../../forms/sign-in-provider';

/**
 * The URL the gateway makes as the server's client id (decision 0074): one
 * URL answering client metadata JSON or an HTML page with the callback, by
 * what the service asks (oauth-fixed-clients Q2), so there is nothing to
 * choose, register or keep secret. Its last part is made when the server is
 * added, so the browser never chooses it.
 */
export function UrlClientFields({ urlClientsUrl, redirectUri, provider }: { urlClientsUrl: string; redirectUri: string; provider: SignInProvider }) {
  return (
    <div className={LABEL}>
      <span>The client id the gateway makes for this server</span>
      <span className="rounded-md border border-border bg-muted px-3 py-1.5 font-mono break-all" data-testid="sign-in-client-url">
        {urlClientsUrl}/…
      </span>
      <span className="text-caption text-muted-foreground">
        Its last part is made when you add the server. {provider.name} reads it and finds the callback {redirectUri} there. No secret and nothing to register.
      </span>
    </div>
  );
}
