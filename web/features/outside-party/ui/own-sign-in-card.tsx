import { CircleAlert } from 'lucide-react';
import type { inferRouterOutputs } from '@trpc/server';
import type { ReactNode } from 'react';

import type { GatewayRouter } from '../../../../src/adapters/trpc/router.js';
import { signInProviderOf } from '../../forms/sign-in-provider';
import { Outcome } from '../../forms/ui/outcome';
import { BUTTONS, CARD, COMPACT_CARD, TOUCH_ACTION } from '../../forms/ui/look';
import type { Tone } from '../../outside-parties/party-kinds';
import { StatusBadge } from '@aeolus-fleet/ui';
import { toneIcon } from '../../../lib/tone-icons';
import { Tag } from '../../outside-parties/ui/tag';
import { dayAndTimeOf, whenWordsOf, type SignInOutcome, type SignInOutcomeKind } from '../own-sign-in';
import type { SignInClientView } from './change-sign-in-client-form';
import { Fact } from './fact';
import { RemoveSignInForm, SignInForm } from './own-sign-in-forms';

type OwnSignIn = inferRouterOutputs<GatewayRouter>['parties']['ownSignIn'];

/** Your sign-in as the page read it: the API's answer, no person ship in the fleet to sign in as, or why the API refused. */
export type OwnSignInRead = { kind: 'read'; own: OwnSignIn } | { kind: 'noPersonShip'; fleetName: string } | { kind: 'refused'; message: string };

const BADGES: Record<OwnSignIn['state'], { tone: Tone; label: string }> = {
  notSignedIn: { tone: 'ended', label: 'Not signed in' },
  signedIn: { tone: 'ok', label: 'Signed in' },
  lost: { tone: 'attention', label: 'Lost' },
};

/** How each outcome is said: its words and tone, and whether it is an alert. */
function saidOf(kind: SignInOutcomeKind, party: string): { message: string; tone: Tone; isAlert: boolean } {
  switch (kind) {
    case 'signedIn':
      return { message: `You are signed in to ${party}.`, tone: 'ok', isAlert: false };
    case 'removed':
      return { message: `Your sign-in to ${party} is removed.`, tone: 'ok', isAlert: false };
    case 'failed':
      return { message: 'The sign-in did not finish: press Sign in again.', tone: 'attention', isAlert: true };
    case 'turnedAway':
      return { message: `That ${party} account is another person's sign-in in this fleet: sign in as your own.`, tone: 'attention', isAlert: true };
    case 'cancelled':
      return { message: `You are not signed in to ${party}: the sign-in was cancelled or refused there.`, tone: 'ended', isAlert: false };
    case 'unavailable':
      return { message: `${party}'s sign-in did not answer: try again in a moment.`, tone: 'attention', isAlert: true };
  }
}

const NOTE_TONES: Record<Tone, string> = {
  waiting: 'border-tone-waiting-border bg-tone-waiting-bg text-tone-waiting-fg',
  active: 'border-tone-active-border bg-tone-active-bg text-tone-active-fg',
  ok: 'border-tone-ok-border bg-tone-ok-bg text-tone-ok-fg',
  attention: 'border-tone-attention-border bg-tone-attention-bg text-tone-attention-fg',
  ended: 'border-tone-ended-border bg-tone-ended-bg text-tone-ended-fg',
};

/** How the sign-in went, with the authorization server's error code beside it where it answered one. */
function Said({ outcome, party }: { outcome: SignInOutcome; party: string }) {
  const { message, tone, isAlert } = saidOf(outcome.kind, party);
  return (
    <>
      <p role={isAlert ? 'alert' : 'status'} className={`rounded-md border px-3 py-2 ${NOTE_TONES[tone]}`}>
        {message}
      </p>
      {outcome.serverError === null ? null : (
        <div>
          <Tag isMono>{outcome.serverError}</Tag>
        </div>
      )}
    </>
  );
}

function providerRefusalOf(outcome: SignInOutcome | null, { issuer, party }: { issuer: string | undefined; party: string }) {
  if (issuer === undefined) {
    return null;
  }
  const provider = signInProviderOf(issuer);
  if (outcome?.kind === 'failed' && outcome.serverError === 'invalid_client') {
    return {
      title: `${provider.name} refused the sign-in: invalid_client`,
      detail: `${provider.name} did not accept the client id or secret. Someone with fleet:manage can check them in ${provider.clientPlace} and change the client here. Then sign in again.`,
      canChange: true,
    };
  }
  if (outcome?.kind === 'cancelled' && outcome.serverError === 'access_denied') {
    return {
      title: `You did not allow ${party} at ${provider.name}`,
      detail: provider.testingWarning === null
        ? `${provider.name} answered access_denied. Sign in again if you want to grant access.`
        : 'Google answered access_denied. You may have pressed Cancel, or the client may be in Testing and your account is outside its list of test users. Sign in again, or ask the server’s owner to add you as a test user.',
      canChange: false,
    };
  }
  return null;
}

function accountOf({ outsideAccount }: { outsideAccount: { subject: string | null; name: string | null } }): ReactNode {
  return outsideAccount.name ?? outsideAccount.subject ?? <span className="text-muted-foreground">Not known</span>;
}

function OwnBody({ own, fleetId, party, now }: { own: OwnSignIn; fleetId: string; party: string; now: Date }) {
  switch (own.state) {
    case 'notSignedIn':
      return (
        <>
          <p className="text-muted-foreground">Until you sign in, your ships&apos; calls to {party} are refused.</p>
          <SignInForm fleetId={fleetId} party={party} label="Sign in" kind="primary" />
        </>
      );
    case 'signedIn':
      return (
        <>
          <dl className="grid gap-3">
            <Fact label="Account">{accountOf(own)}</Fact>
            <Fact label="Signed in">{whenWordsOf(own.signedInAt, now)}</Fact>
            <Fact label="Last used">{own.lastUsedAt === null ? 'Not yet' : whenWordsOf(own.lastUsedAt, now)}</Fact>
          </dl>
          <div className="flex flex-wrap items-start gap-2">
            <SignInForm fleetId={fleetId} party={party} label="Sign in again" kind="secondary" />
            <RemoveSignInForm fleetId={fleetId} party={party} />
          </div>
        </>
      );
    case 'lost':
      return (
        <>
          <p>
            {own.lost.why === 'client_changed'
              ? <>The OAuth client id changed on {dayAndTimeOf(own.lost.at)}.</>
              : <>{party} refused to refresh it on {dayAndTimeOf(own.lost.at)}: <span className="font-mono text-code">{own.lost.why}</span>.</>}
            {' '}Your ships&apos; calls to {party} are refused.
          </p>
          <dl className="grid gap-3">
            <Fact label="Account">{accountOf(own)}</Fact>
            <Fact label="Last used">{own.lastUsedAt === null ? 'Not yet' : whenWordsOf(own.lastUsedAt, now)}</Fact>
          </dl>
          <SignInForm fleetId={fleetId} party={party} label="Sign in again" kind="primary" />
        </>
      );
  }
}

/**
 * Your own sign-in to a server where each person signs in (decision 0067,
 * M2), between the server's facts and its tools: not signed in, signed in
 * as an outside account, or lost; how a sign-in went when the browser comes
 * back. Every account of the fleet with a person ship sees it (Q16).
 */
export function OwnSignInCard({ fleetId, party, read, outcome, now, issuer, address, changeClientUrl, client }: { fleetId: string; party: string; read: OwnSignInRead; outcome: SignInOutcome | null; now: Date; issuer?: string; address?: string; changeClientUrl?: string; client?: SignInClientView }) {
  const refusal = providerRefusalOf(outcome, { issuer, party });
  if (refusal !== null && read.kind === 'read') {
    const canChange = refusal.canChange && changeClientUrl !== undefined;
    return (
      <section className={`${COMPACT_CARD} grid gap-6`} data-testid="outside-party-sign-in">
        <div role="alert" className={`grid grid-cols-[auto_1fr] items-start gap-2 rounded-md border p-3 ${NOTE_TONES.attention}`}>
          <CircleAlert aria-hidden="true" className="mt-1 size-4" />
          <div className="grid gap-1">
            <h2 className="font-semibold">{refusal.title}</h2>
            <p className="text-caption">{refusal.detail}</p>
          </div>
        </div>
        <dl className="grid gap-1 text-caption">
          {address === undefined ? null : <Fact label="Address" isCompact><span className="break-all font-mono">{address}</span></Fact>}
          {refusal.canChange && client !== undefined ? (
            <>
              <Fact label="OAuth client" isCompact><span className="break-all font-mono">{client.clientId}</span></Fact>
              <Fact label="Redirect URI" isCompact><span className="break-all font-mono">{client.redirectUri}</span></Fact>
            </>
          ) : null}
          <Fact label="Your sign-in" isCompact>{BADGES[read.own.state].label}</Fact>
        </dl>
        <div className="flex flex-wrap gap-2">
          {canChange ? <a href={changeClientUrl} className={`${BUTTONS.primary} ${TOUCH_ACTION}`}>Change the client</a> : null}
          <SignInForm fleetId={fleetId} party={party} label="Sign in again" kind={canChange ? 'secondary' : 'primary'} isTouchAction hasExternalIcon={!refusal.canChange} />
        </div>
      </section>
    );
  }
  const badge = read.kind === 'read' ? BADGES[read.own.state] : null;
  return (
    <section className={`${CARD} grid gap-3`} data-testid="outside-party-sign-in">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-section font-semibold">Your sign-in</h2>
        {badge === null ? null : <StatusBadge tone={badge.tone} icon={toneIcon(badge.tone)} label={badge.label} look="pill" />}
      </div>
      {read.kind === 'read' && outcome !== null ? <Said outcome={outcome} party={party} /> : null}
      {read.kind === 'read' ? (
        <OwnBody own={read.own} fleetId={fleetId} party={party} now={now} />
      ) : read.kind === 'noPersonShip' ? (
        <p className="text-muted-foreground">Signing in needs a person ship in {read.fleetName}.</p>
      ) : (
        <Outcome state={{ kind: 'refused', message: read.message }} />
      )}
    </section>
  );
}
