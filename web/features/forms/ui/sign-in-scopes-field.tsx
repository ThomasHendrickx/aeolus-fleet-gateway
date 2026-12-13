'use client';

import { useId, useState } from 'react';

import { Checkbox } from '@aeolus-fleet/ui';

import { outsideScopeListOf } from '../outside-scopes';

function scopesCounted(count: number): string {
  return count === 1 ? '1 scope' : `${String(count)} scopes`;
}

/** What a sign-in that asks the service for offline access says of it (oauth-fixed-clients Q4). */
export function lastingSignInOf(provider: string): string {
  return `Lasting sign-in: the gateway also asks ${provider} for offline access, so a sign-in refreshes past the first hour.`;
}

/**
 * The scopes each person's sign-in asks for, kept from the server's list
 * (decision 0067, oauth-fixed-clients Q3): a box per scope, every one kept at
 * first, sent in one field apart by spaces. It says how many are kept, where
 * the scopes start, and, where Google is asked for offline access (Q4), that
 * the sign-in lasts.
 */
export function SignInScopesField({ scopes, kept, provider, isOfflineAccessAsked, name }: { scopes: readonly string[]; kept: readonly string[]; provider: string; isOfflineAccessAsked: boolean; name: string }) {
  const fieldId = useId();
  const [keeping, setKeeping] = useState<readonly string[]>(kept);
  const list = outsideScopeListOf(scopes);
  const keptInOrder = scopes.filter((scope) => keeping.includes(scope));
  const keep = (scope: string, isKept: boolean) => {
    setKeeping((before) => (isKept ? [...before, scope] : before.filter((each) => each !== scope)));
  };
  return (
    <fieldset className="grid min-w-0 gap-3" data-testid="sign-in-scopes">
      <legend className="mb-3 font-medium">What each person is asked to allow</legend>
      <p className="text-muted-foreground">
        {provider} names {scopesCounted(scopes.length)}. Keep only what your fleet&apos;s ships need. Each person sees these on {provider}&apos;s own screen and can allow fewer.
      </p>
      <input type="hidden" name={name} value={keptInOrder.join(' ')} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4 gap-y-0.5 max-sm:grid-cols-1" data-testid="sign-in-scopes-list">
        {list.scopes.map((item, index) => (
          <label key={item.scope} htmlFor={`${fieldId}-${String(index)}`} className="flex items-start gap-2 py-1">
            <Checkbox id={`${fieldId}-${String(index)}`} className="mt-0.5" checked={keeping.includes(item.scope)} onCheckedChange={(isKept) => { keep(item.scope, isKept); }} />
            <span className="grid min-w-0">
              <span className="font-mono text-code break-all">{item.name}</span>
              {item.description === null ? null : <span className="text-caption text-muted-foreground">{item.description}</span>}
            </span>
          </label>
        ))}
      </div>
      <p className="text-caption text-muted-foreground" aria-live="polite">
        {keptInOrder.length} of {scopes.length} kept.{list.start === null ? null : ` Scopes start with ${list.start}.`}
        {isOfflineAccessAsked ? ` ${lastingSignInOf(provider)}` : null}
      </p>
    </fieldset>
  );
}
