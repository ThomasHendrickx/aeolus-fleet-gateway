# Outside credentials sealed at rest

Design for [gateway issue #469](https://github.com/ThomasHendrickx/aeolus-fleet-gateway/issues/469).

## 1. Purpose (agreed by Thomas)

A person who connects an outside service should be able to trust that a copy of the gateway database, including a backup, replica or support dump, cannot be used on its own to access that service.

The gateway seals every outside credential it keeps with a gateway key. It opens credentials only for the operation that needs them, such as calling a service or refreshing a person's sign-in. People can still see connection and sign-in status without seeing credentials.

## 2. Lessons to check against

| Lesson | Source |
| --- | --- |
| Apply one sealing rule to the whole outside credential vault, including credentials held only while someone finishes setup. | #469, [#467 Q1](../oauth-fixed-clients/README.md) |
| The gateway holds outside credentials. Ships, messages, statements, verified facts and grant lists carry none. Core still decides fleet reach. | [Blueprint](https://github.com/ThomasHendrickx/aeolus-fleet/blob/main/docs/blueprint.md), decisions 0056, 0059 and 0067 |
| Keep each person's grant and its issuer-bound client. Refresh one at a time and store the new token first. Revoke grants and delete only a client the gateway registered. | Decisions 0067 and 0074 |
| Core seals on write and opens on use. A database copy lacks a usable key. A seal moved to another row or fleet fails to open. When a key is unavailable, the operation fails without committing a partial change. These are checks for the gateway design. | [0068, sealed fleets](https://github.com/ThomasHendrickx/aeolus-fleet/blob/main/docs/decisions/0068-sealed-fleets.md) |
| One user before 1.0. Keep one storage path with no compatibility layer. | [Decision 0013](https://github.com/ThomasHendrickx/aeolus-fleet/blob/main/docs/decisions/0013-breaking-changes-before-1-0.md) |

## 3. Today's storage in the gateway

| Gateway database record | Credential kept in plain text | What uses it |
| --- | --- | --- |
| `Party.credential` | Bearer token, OAuth client secret, or sign-in client's secret and registration access token when supplied by the issuer | Server calls, sign-in and refresh, revocation and cleanup of a registered client |
| `ClientSecretDraft.clientSecret` | Supplied sign-in client secret between the client and owner steps | Adding a server |
| `PartyGrant.accessToken`, `PartyGrant.refreshToken` | Each person's outside access token and optional refresh token | Tool reads and calls as that person, refresh, and revocation |
| `A2aPushConfig.token`, `A2aPushConfig.authentication` | Outside client's webhook token and authentication | Sending task updates to the client's webhook |
| `SlackWorkspace`, `SlackApp` | Slack configuration access and refresh tokens, app client and signing secrets, installed bot token | Managing apps, installing a bot, verifying Slack requests and calling Slack |

The [gateway schema](../../../src/adapters/prisma/schema.prisma) defines these records. The gateway already seals short-lived OAuth state with its PKCE verifier in [the sign-in flow](../oauth-fixed-clients/README.md#3-todays-oauth-flow-in-the-gateway). Core crew tokens and fleet account grants authenticate to Aeolus and sit outside the outside-service credential boundary.

The party store reads the credential with the party. Grant queries also inspect client metadata such as `brokenAt` inside that JSON. An inbound bearer credential is stored as a hash in `Party.bearerHash`; the gateway can verify it without recovering the bearer.

## 4. Questions for Thomas


### Q1. Where does the gateway get its key?

A database copy must be useless on its own. The running gateway needs a key to use the connections it holds.

1. **One key in the gateway's deployment secret store.** The operator supplies the same dedicated key to the gateway and its workers. The database never holds the key.
2. **A managed key service.** The gateway asks a separate key service to unlock its credentials.
3. **None of these.** State the outcome you want instead.

**Decided (option 1).** A dedicated deployment secret meets the database-copy goal with one operational dependency the operator already manages.

### Q2. How is the gateway key replaced?

Changing the key must let existing connections keep working. A replacement can be planned during a short maintenance window.

1. **Replace the key during maintenance.** Pause gateway writers, reseal all credentials in one operation, and resume with the new key. Keep the old key separately for backups made under it until those backups expire.
2. **Replace the key while running.** Accept both keys during the change and reseal stored credentials in the background.
3. **None of these.** State the outcome you want instead.

**Decided (option 1).** One maintenance window avoids a permanent two-key read path for one user. Replacing the gateway key alone cannot undo a credential leak.

### Q3. Which parts of each connection record are sealed?

The gateway needs some connection details to list a service or tell someone to sign in again. Anyone who copies the database must still lack the secrets needed to use it.

1. **Seal every secret field.** Seal every usable credential across the storage map, including setup drafts and credentials used for refresh, revocation and cleanup. Keep public identifiers and status readable.
2. **Seal whole credential records.** Open the record to read its public details as well as its secrets.
3. **None of these.** State the outcome you want instead.

**Decided (option 1).** Status and connection lists can work without opening credentials, and every usable secret follows the same rule.

### Q4. How do existing plaintext rows move to sealed storage?

The existing connections need to work after the upgrade. Copies taken before sealing still have the old plaintext.

1. **Seal existing rows in one maintenance cutover.** Pause writers, convert all existing secrets before starting the updated gateway, and resume only once conversion succeeds. Track existing plaintext backups separately until they are retired.
2. **Reconnect after the upgrade.** Remove stored plaintext and ask the person to set up each connection and sign in again.
3. **None of these.** State the outcome you want instead.

**Decided (option 1).** A one-time conversion preserves the current connections and leaves one storage format.

### Q5. What happens when the key is missing or cannot open a credential?

A missing or wrong key can stop a call or refresh. That failure should not look like the outside service revoked someone's sign-in.

1. **Refuse only operations that need the key.** Show that the gateway key needs attention. Preserve stored credentials and grants. Connection status stays readable, and restoring the correct key lets operations work again.
2. **Hold the gateway offline.** Keep every gateway operation unavailable until the correct key returns.
3. **None of these.** State the outcome you want instead.

**Decided (option 1).** People can see what needs attention without losing a grant or permitting an unsealed write.

## 5. Flows

### Store and use a credential

```mermaid
flowchart TD
  A[Approve, sign in, refresh or configure a connection] --> B{Can the gateway seal the secret?}
  B -- Yes --> C[Commit sealed fields and connection metadata together]
  B -- No --> F[Report a credential storage error and keep existing records]
  D[Read connection status] --> E[Read public fields only]
  G[Call, refresh, verify or revoke] --> H{Can the gateway open the required fields?}
  H -- Yes --> I[Use the credential in memory for this operation]
  H -- No --> J[Report a credential error and preserve the grant]
  I -- New credential returned --> B
  I -- No credential returned --> K[Apply the existing operation outcome]
```

- Seal and open at the gateway's storage boundary. Bind each seal to its fleet, record and field so a copy moved elsewhere fails to open. Keep secret values and key material out of logs, status and fleet messages.
- Check key availability before an outside call that can issue or rotate a credential. If a replacement cannot be stored, report failure and preserve the old local record. The outside service may already have invalidated that old credential.
- Missing or wrong key material and an invalid seal refuse the affected operation. Keep connection status readable and surface the credential error without asking the person to sign in again. Restoring the correct key restores access to intact seals. A damaged seal needs an intact backup or a replacement credential.

### Convert existing rows or replace the key

```mermaid
flowchart TD
  A[Pause and drain all gateway writers] --> B[Supply the target key and the current key for rotation]
  B --> C{Can every secret be converted and verified?}
  C -- No --> D[Roll back and resolve the error before resuming]
  C -- Yes --> E[Commit the conversion as one unit]
  E --> F[Start all gateway processes with the target key]
  F --> G{Can the gateway open converted credentials?}
  G -- Yes --> H[Resume writes]
  G -- No --> I[Keep writers paused and correct the deployed key]
```

The initial cutover seals the plaintext rows in section 3 and removes their plaintext fields as part of the conversion. Rotation opens the existing seals and writes new seals. The regular gateway uses one key and one storage format. If the process stops before commit, the original records remain. If it stops after commit, resume with the target key. Keep historical keys separately for the lifetime of backups that require them. Backups made before cutover still contain plaintext and must be tracked until retired.

## 6. Build slices

| Slice | Done when |
| --- | --- |
| 1. Gateway key and sealed fields | The gateway can seal and open a field with its dedicated deployment key. Missing or wrong keys, tampering and moving a seal across fleets, rows or fields are covered. |
| 2. Outside credential paths | Party credentials, client secret drafts, grants, A2A webhooks and Slack use the same sealing rule. Integration tests verify stored values, status reads without opening secrets, and refusal without losing a grant or writing plaintext. |
| 3. Maintenance cutover and rotation | An operator can convert the full vault and replace its key with all writers paused. Database tests cover rollback, interruption before and after commit, and restart with the correct key. Document the backup and key retention steps. |

Deploy the sealed storage and maintenance tooling together. Run the cutover before starting gateway processes that use sealed storage.

## 7. Deployment maintenance

1. Pause and drain every gateway process, including workers. Keep traffic and jobs paused through the credential check.
2. Before the first cutover, track all pre-cutover backups, replicas and dumps that hold plaintext until they are retired. For rotation, retain the previous key in the deployment secret store separately from the backups that require it until those backups expire.
3. Run `aeolus-gateway migrate` from the release that ships both sealed storage and the maintenance commands. Supply the gateway's usual `DATABASE_URL` through the deployment environment.
4. Inject the target 32-byte base64url key as `GATEWAY_CREDENTIAL_KEY` through the deployment secret store. On first cutover run `aeolus-gateway seal-credentials` against the pre-sealing vault. For a replacement also inject the current key as `GATEWAY_PREVIOUS_CREDENTIAL_KEY` for the maintenance process and run `aeolus-gateway rotate-credentials`.
5. Require a zero exit status. If the command fails or its exit status is lost, keep writers paused, resolve the error and rerun the same command with the same keys. Each command leaves fields that authenticate under the target key unchanged. Rotation requires every remaining credential to authenticate under the current key.
6. Start the new gateway and workers with `GATEWAY_CREDENTIAL_KEY` set to the target key. Keep the previous key out of their environments. With general traffic and jobs still paused, check that the gateway can use a converted credential in a read-only outside operation, then resume writes. Verify restored historical backups with the key that was in use when each backup was taken.
