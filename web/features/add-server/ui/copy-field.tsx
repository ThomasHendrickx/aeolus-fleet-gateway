'use client';

import { useState } from 'react';

import { Check, Copy } from 'lucide-react';

import { BUTTONS, SMALL_BUTTON } from '../../forms/ui/look';

type CopyState = 'idle' | 'copied' | 'failed';

/** A value to copy as it is, such as the callback URL to register at a service: Copy says at once whether it was copied. */
export function CopyField({ value, testId }: { value: string; testId: string }) {
  const [state, setState] = useState<CopyState>('idle');
  const copy = () => {
    // Inside the promise, so a browser without the Clipboard API (a non-local HTTP origin) fails as a refusal does, visibly.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(value))
      .then(
      () => { setState('copied'); },
      () => { setState('failed'); },
    );
  };
  return (
    <span className="grid gap-1">
      <span className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-muted py-1.5 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 font-mono break-all" data-testid="sign-in-client-callback">{value}</span>
        <button type="button" className={`${BUTTONS.secondary} ${SMALL_BUTTON} flex-none`} onClick={copy} data-testid={testId} data-state={state === 'idle' ? 'idle' : state === 'copied' ? 'success' : 'failure'}>
          {state === 'copied' ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
          {state === 'copied' ? 'Copied' : 'Copy'}
        </button>
      </span>
      {state === 'failed' ? <span role="alert" className="text-meta text-destructive-text">Copying failed: select the URL and copy it.</span> : null}
    </span>
  );
}
