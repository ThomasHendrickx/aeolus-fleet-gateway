# Outside credentials sealed at rest

Design for [gateway issue #469](https://github.com/ThomasHendrickx/aeolus-fleet-gateway/issues/469).

## 1. Purpose (for Thomas to agree)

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
