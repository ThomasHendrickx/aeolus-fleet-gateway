# OAuth MCP servers with a fixed or URL client: Google and Home Assistant

Stage one of the design for [issue #467](https://github.com/ThomasHendrickx/aeolus-fleet-gateway/issues/467): the purpose, the lessons to check against, and a map of today's OAuth flow. Questions and mockups come in stage two, once Thomas agrees the purpose. Nothing below is a detailed decision.

## What we found first

The ability the issue asks for already exists in part. [Decision 0074](https://github.com/ThomasHendrickx/aeolus-fleet/blob/main/docs/decisions/0074-outside-oauth-client-identities.md) and its [design](https://github.com/ThomasHendrickx/aeolus-fleet/blob/main/docs/design/oauth-servers/client-identities.md) (issue #348) added two choices beside automatic registration, and gateway PR #366 built them:

- **Supplied client**: a client id, with a secret for form-secret or Basic authentication, and the gateway's callback URL shown to register at the service.
- **Gateway URL**: a URL client id the gateway makes per server, plain (Home Assistant's IndieAuth style) or as a client metadata document.

The error in the issue ("offers no dynamic registration") is what **Automatic registration**, the default, answers. So #467 is not "add fixed clients" but "make the two real servers connect, and keep their sign-ins alive". Reading Google's public metadata (13 Dec) shows where today's flow falls short for Google:

| What Google publishes | What today's flow does with it | Effect |
| --- | --- | --- |
| Calendar's protected resource metadata names `https://accounts.google.com/` (trailing slash); the issuer is `https://accounts.google.com` | The issuer must equal the named authorization server | Adding may fail its issuer check. To verify |
| The RFC 8414 metadata lists no `scopes_supported`; the OpenID metadata lists `openid email profile`, never `offline_access` | `offline_access` and `openid` are added only when listed | No refresh token: the grant ends after about an hour. Possibly no ID token, so no outside account is named |
| Google gives a refresh token only for `access_type=offline` (and again only with `prompt=consent`) | Not sent | Same: no refresh token |
| The MCP endpoint answers an unauthenticated `initialize` with 200, not 401 | Scope falls back to every scope in the resource metadata | Every person is asked for all twelve Calendar scopes, full write included |
| Token authentication `client_secret_post` and `client_secret_basic` only; PKCE S256 stated | Supplied client supports both | Works |

For Home Assistant the gateway URL path exists but has not been proven against a real installation: whether its `/api/mcp` serves protected resource metadata and authorization server metadata that pass the gateway's discovery, and whether it states `none` token authentication. The 0074 design already says it does not promise a particular Home Assistant installation. The user guide still says gateway URL clients are not supported, which no longer matches the code.

## 1. Purpose (for Thomas to agree)

**Who connects what.** A person allowed to add servers (`fleet:manage`) adds Google Calendar, Google Drive or Home Assistant as an outside MCP server. For Google they first create an OAuth client in their own Google Cloud project and register the gateway's callback URL there. Then each person of the fleet signs in with their own outside account, and the ships they own call the server under that person's grant.

**What the person adding the server must be able to do.**

- See, before they leave for Google Cloud, the exact callback URL to register.
- Enter the client id and secret Google gave them, and have the gateway keep the secret on the server, never shown again.
- Not have every person asked for every scope the server lists when the server's own answer does not narrow them (Google names none on its 401). Whether and how is a stage two question: 0067 rejected the approver picking outside scopes.
- Add Home Assistant without a client id, through the gateway URL client.
- When adding fails, read why, and be pointed to the client choice that fits (the "no dynamic registration" refusal today names no way forward).

**What each person must get.** A sign-in that lasts: the grant refreshes past the first hour and keeps working until the person or an approver removes it, or the outside service revokes it. Their outside account is named on the server's page.

**What stays the same.** Decision 0067 (a grant per person, whose grant a call uses, no usable grant answered at once, refresh ahead and idle, who removes and sees grants) and decision 0074 (one issuer-bound client per party, automatic registration the default, no silent fallback, never delete a supplied client). Discovery from the protected resource, issuer binding, PKCE S256, `resource`, `state` and `iss` checks. Secrets, tokens and client secrets stay in the gateway's own database and never reach a ship, a message, a statement or a verified fact. Policy stays in core.

**Out of scope.** A Google client the gateway or Aeolus hosts for everyone (each fleet brings its own). Google Workspace domain-wide delegation or service accounts. Any OAuth service beyond what Google and Home Assistant need.

## 2. Lessons to check against

Each line is a check the stage two design must pass.

| Lesson | Source |
| --- | --- |
| **A grant per person.** A call carries its asking ship's owner's grant; a ship argo owns is refused; no usable grant answers an error at once and tells the person once | 0067 |
| **One issuer-bound client per party**, automatic, supplied or gateway URL, chosen explicitly; a refused method never switches to another; never delete a supplied client | 0074 |
| **Refresh ahead and idle, one at a time, new token stored first.** A grant with no refresh token cannot meet this today: `refreshGrant` ends it as `noRefreshToken` | 0067, `src/core/party-grants/refresh-grant.ts` |
| **The spec's default scopes.** The 401's `scope`, else all `scopes_supported`, with `offline_access` and `openid` when listed. The approver picking outside scopes was rejected in 0067: letting the person adding the server narrow scopes reopens that, so it is a question for Thomas, not a decision here | 0067 (Rejected) |
| **Secrets stay on the server.** Ships hold only their own crew token, scopes are stored server side, never carried. The gateway keeps outside credentials as the trierarch keeps its sessions' tokens; no outside party holds a crew token, no session holds an outside token (MCP forbids token passthrough) | 0002, interop lessons "Contained access" and "No rights travel with a message" |
| **Verified facts keep the issuer only**, never a credential or URL path | 0059, 0067 |
| **Policy stays in core.** The gateway decides no reach; outside OAuth scopes never become fleet scopes | 0016, 0056, interop lesson "Policy stays in core" |
| **Every caller is a ship, and the gateway commissions proxy ships once a party is approved** | I-5, interop lesson "Every caller is a ship" |
| **Outside parties are a switch per fleet, off by default** | I-3, 0056 |
| **MCP out true to 0040:** hand again only where repeating is safe. A call that fails for a missing grant is answered, never held | I-7, 0067 |
| **One waiting `inbox` call per proxy ship; async by default.** Unaffected: this design changes how a grant is obtained, not how calls are delivered | I-8, I-9 |
| **I-1, I-2, I-4, I-6** (wake pattern, completion rule, federation, one package) are untouched by this design | interop 4 |
| **Both specs move fast.** MCP authorization allows several client identity mechanisms; Google's own rules (`access_type`, `prompt`) are outside the MCP spec | interop lessons, MCP authorization 2026-07-28 |
| **Minimal before 1.0.0.** No compatibility layer; breaking changes allowed | 0013 |
| **Payloads at most 256 KB** (unaffected) | 0006 |

## 3. Today's OAuth flow in the gateway

The gateway is an OAuth client of the outside service here (MCP out). Its own authorization server for MCP clients coming in (`src/core/oauth/`) is a different flow and out of scope.

```mermaid
sequenceDiagram
  participant P as Person adding the server
  participant W as Add page (web/features/add-server)
  participant A as createAddSignInServer
  participant D as AuthorizationServers.discover
  participant S as Outside authorization server
  participant G as Party sign-in routes
  P->>W: Address, Each person signs in, OAuth client choice
  W->>A: parties.approve (tRPC) with the client choice
  A->>D: discover(url)
  D->>S: initialize (401 scope), protected resource metadata, AS metadata
  D-->>A: issuer, endpoints, scopes, auth methods, PKCE methods
  A->>A: S256 stated? scopeOf: 401 scope, else resource scopes, plus offline_access and openid if listed
  alt automatic
    A->>S: RFC 7591 registration (or NO_DYNAMIC_REGISTRATION)
  else supplied
    A->>A: check id, secret and method against the metadata
  else gateway URL
    A->>A: new URL client id, public
  end
  A->>A: approveParty: store the SignInClient, commission and crew the proxy ship
  P->>G: Sign in
  G->>S: authorize: client_id, redirect_uri, scope, state, PKCE, resource
  S-->>G: callback with code (iss checked where stated)
  G->>S: token: code, verifier, resource, client authentication
  S-->>G: access token, refresh token if any, ID token if openid
  G->>G: store the grant per person, read the tools
```

| Step | Code |
| --- | --- |
| Client choice on the page, callback URL shown | `web/features/forms/ui/sign-in-client-fields.tsx`, `web/features/forms/server-credential.ts` |
| Adding: discovery checks, scope, client choice, approve | `src/core/parties/add-sign-in-server.ts` (`createAddSignInServer`, `scopeOf`, `ADDED_SCOPES`) |
| Discovery and dynamic registration | `src/adapters/oauth/authorization-servers.ts` (through `@modelcontextprotocol/client`) |
| The stored client | `src/core/vault/credential.ts` (`SignInClient`), kept as JSON in the party's `credential` column of the gateway's database |
| Start of a person's sign-in: state sealed with the PKCE verifier, ten minutes | `src/core/party-grants/start-party-sign-in.ts`, `src/adapters/crypto/party-sign-in-seals.ts` |
| Authorize URL, code redemption, refresh, revocation, client deletion | `src/adapters/oauth/party-sign-ins.ts` |
| Callback: state, `iss`, ID token issuer and audience, one outside account per person | `src/core/party-grants/complete-party-sign-in.ts` |
| Keeping grants alive; no refresh token ends the grant | `src/core/party-grants/refresh-grant.ts`, `keep-grants-alive.ts` |
| A call under the grant; sign-in needed notice | `src/core/party-grants/call-grant.ts`, `tell-sign-in-needed.ts` |
| Retiring a party: revoke grants, delete only an owned registered client | `src/core/party-grants/end-party-grants.ts`, `src/core/parties/retire-party.ts` |

Where it stops for #467: the default choice refuses servers without dynamic registration, and the refusal does not name the other choices; the scope sent to Google holds neither `offline_access` nor `access_type=offline`, so Google answers no refresh token and the grant ends with the access token; the issuer check against Google's trailing-slash name is unverified; the Home Assistant path is unproven against a real installation.
