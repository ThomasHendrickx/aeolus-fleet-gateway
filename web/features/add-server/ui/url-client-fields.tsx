'use client';

import { useId, useState } from 'react';

import { Label } from '@aeolus-fleet/ui';

import { LABEL, SELECT } from '../../forms/ui/look';

/** A URL the gateway makes as the server's client id (decision 0074): plain, or served as a client metadata document, with the exact callback the service must allow. */
export function UrlClientFields({ fields, redirectUri, isModeInvalid }: { fields: Readonly<Record<string, string>>; redirectUri: string; isModeInvalid: boolean }) {
  const fieldId = useId();
  const [urlMode, setUrlMode] = useState(fields.signInClientUrlMode === 'document' ? 'document' : 'plain');
  return (
    <div className="grid gap-3.5 border-t border-border pt-3.5">
      <p className="text-muted-foreground">The gateway creates a distinct public client URL for this server. No client secret is needed.</p>
      <Label htmlFor={fieldId} className={LABEL}>
        <span>URL mode</span>
        <select id={fieldId} className={SELECT} name="signInClientUrlMode" value={urlMode} onChange={(event) => { setUrlMode(event.target.value); }} aria-invalid={isModeInvalid} data-testid="sign-in-client-url-mode">
          <option value="plain">Plain URL</option>
          <option value="document">Metadata document</option>
        </select>
      </Label>
      <p className="text-muted-foreground">
        {urlMode === 'document' ? 'The service must advertise client metadata document support. The gateway publishes the client URL with this exact callback:' : 'Choose this only if the service accepts a URL as its client id and allows this exact callback:'}
      </p>
      <p className="font-mono break-all" data-testid="sign-in-client-callback">{redirectUri}</p>
    </div>
  );
}
