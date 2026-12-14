import { Label } from '@aeolus-fleet/ui';

import { inFleet } from '../../../lib/gateway-api/page-account';
import { readOf, type SignedInPage } from '../../../lib/gateway-api/page-api';
import { ActionForm } from '../../forms/ui/action-form';
import { FormCheckbox } from '../../forms/ui/form-checkbox';
import { BUTTONS, CARD } from '../../forms/ui/look';
import { OwnerField } from '../../forms/ui/owner-field';
import { partyPath } from '../../outside-parties/paths';
import { ChangeSignInClientForm } from './change-sign-in-client-form';
import { changeParty } from '../actions';
import { EVERY_APP_SHIP_SCOPES, SCOPE_FIELD_PREFIX, SCOPES_SHOWN_FIELD } from '../scope-changes';
import { GRANTING_SCOPE, OWNING_SCOPE, Refusal } from '../../../../bridge/outside-party/ui/outside-party';

/** A scope's plain label, beside the scope itself. */
const SCOPE_LABELS: Record<string, string> = {
  'messages:send': 'Send',
  'messages:receive': 'Receive',
  'fleet:read': 'Read the fleet',
};

/** One scope row: a locked row shows the scope ticked or not and sends nothing. */
function ScopeRow({ scope, isLocked = false, isChecked = false }: { scope: string; isLocked?: boolean; isChecked?: boolean }) {
  const fieldId = 'party-scope-' + scope;
  return (
    <Label htmlFor={fieldId + '-0'} className="flex items-center gap-2">
      <FormCheckbox id={fieldId + '-0'} defaultChecked={isLocked ? true : isChecked} disabled={isLocked} {...(isLocked ? {} : { name: `${SCOPE_FIELD_PREFIX}${scope}` })} />
      <span>{Object.hasOwn(SCOPE_LABELS, scope) ? SCOPE_LABELS[scope] : scope}</span>
      <span className="font-mono text-code text-muted-foreground">{scope}</span>
      {isLocked ? <span className="text-muted-foreground">(locked)</span> : null}
    </Label>
  );
}

/**
 * Changing a party's owner (fleet:owner) and its scopes (scopes:grant):
 * every app ship's scopes locked on, the account's own to tick, and what
 * the party holds beyond them locked as it is.
 */
export async function ChangeParty({ page, name }: { page: SignedInPage; name: string }) {
  const { api, fleetId, scopes } = page;
  const read = await readOf(api.parties.get.query({ name }));
  if (!read.isOk) {
    return (
      <div className="grid max-w-160 gap-4">
        <Refusal>{read.refusal}</Refusal>
      </div>
    );
  }
  const party = read.value;
  const signIn = party.kind === 'mcpServer' ? party.signInScopes : null;
  const client = signIn === null || !scopes.includes('fleet:manage') ? null : await readOf(api.parties.signInClient.query({ name }));
  const owners = scopes.includes(OWNING_SCOPE) ? await readOf(api.parties.ownerChoices.query()) : undefined;
  const held = party.scopes;
  const own = scopes.filter((scope) => !EVERY_APP_SHIP_SCOPES.includes(scope));
  const beyond = held === null ? [] : held.filter((scope) => !EVERY_APP_SHIP_SCOPES.includes(scope) && !own.includes(scope));
  return (
    <div className="grid max-w-160 gap-4">
      {signIn !== null && client?.isOk === true && client.value !== null ? <ChangeSignInClientForm fleetId={fleetId} name={name} issuer={signIn.issuer} client={client.value} /> : null}
      {client?.isOk === false ? <Refusal>{client.refusal}</Refusal> : null}
      <section className={`${CARD} grid gap-3`}>
        <h2 className="text-section font-semibold">{party.name}: owner and scopes</h2>
        <ActionForm action={changeParty} fleetId={fleetId} submit={{ label: 'Save', pending: 'Saving…' }} testId="outside-party-change-form">
          <input type="hidden" name="name" value={party.name} />
          {owners === undefined ? null : owners.isOk ? (
            <OwnerField
              choices={owners.value}
              current={party.ownerShipId === null ? null : { shipId: party.ownerShipId, name: party.ownerName ?? party.ownerShipId }}
              help="A person ship or argo. It answers for this party."
            />
          ) : (
            <Refusal>{owners.refusal}</Refusal>
          )}
          {scopes.includes(GRANTING_SCOPE) && held !== null ? (
            <fieldset className="grid gap-2">
              <legend className="font-medium">Scopes</legend>
              <input type="hidden" name={SCOPES_SHOWN_FIELD} value="true" />
              {EVERY_APP_SHIP_SCOPES.map((scope) => (
                <ScopeRow key={scope} scope={scope} isLocked />
              ))}
              {own.map((scope) => (
                <ScopeRow key={scope} scope={scope} isChecked={held.includes(scope)} />
              ))}
              {beyond.map((scope) => (
                <ScopeRow key={scope} scope={scope} isLocked />
              ))}
            </fieldset>
          ) : null}
        </ActionForm>
        <div>
          <a className={BUTTONS.secondary} href={inFleet(partyPath(party.name), fleetId)}>
            Cancel
          </a>
        </div>
      </section>
    </div>
  );
}
