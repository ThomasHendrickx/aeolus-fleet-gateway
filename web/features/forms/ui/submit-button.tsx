'use client';

import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

import { BUTTONS, type ButtonKind } from './look';

/** A form's button: it says the form is on its way at once, with a spinner, and takes no second press meanwhile. */
export function SubmitButton({ children, pending, kind = 'primary', testId, className = '' }: { children: ReactNode; pending: string; kind?: ButtonKind; testId?: string; className?: string }) {
  const status = useFormStatus();
  return (
    <button type="submit" className={`${BUTTONS[kind]} ${className}`} disabled={status.pending} aria-busy={status.pending} data-testid={testId}>
      {status.pending ? (
        <>
          <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
          {pending}
        </>
      ) : (
        children
      )}
    </button>
  );
}
