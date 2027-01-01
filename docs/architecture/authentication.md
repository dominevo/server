---
title: Authentication
last-verified: 2026-12-26
applies-to:
  - server/backend/src/auth/*.ts
  - server/backend/src/api/core/auth.router.ts
  - server/backend/src/api/core/auth-*.ts
  - server/backend/src/core/auth/auth.service.ts
  - packages/system/src/auth/login-session-manager.ts
  - packages/system/src/auth/session-revocation-bus.ts
  - server/backend/src/auth/session-connections.ts
  - packages/system/src/auth/legacy-token-tables.ts
  - server/backend/src/core/auth/credential-token.service.ts
  - packages/system/src/auth/auth-audit-log.ts
  - packages/system/src/auth/user-management-internal.ts
  - packages/sdk/src/session-keeper.ts
  - packages/addon-admin-ui/src/lib/admin-session.ts
  - packages/system/src/builtins/local-auth/*.ts
  - packages/system/src/auth/hub-identity-key.ts
  - packages/types/src/auth/hub-proof.ts
  - server/backend/src/api/health/hub-proof*.ts
  - server/backend/src/api/health/hub-arrivals.ts
  - server/backend/src/auth/default-gateways.ts
  - packages/system/src/auth/external-identity-manager.ts
  - packages/addon-auth/src/**/*.ts
  - server/backend/src/core/auth/cli-approval.service.ts
  - packages/cli/src/commands/login-approval.ts
  - packages/addon-admin-ui/src/pages/system/Authentication.tsx
  - packages/addon-admin-ui/src/lib/sso-popup.ts
  - packages/addon-admin-ui/src/pages/SsoComplete.tsx
  - packages/system/src/auth/device-credential-manager.ts
  - server/backend/src/api/core/auth-device-cert.procedures.ts
  - packages/types/src/auth/features.ts
  - packages/system/src/auth/effective-features.ts
  - packages/system/src/builtins/local-auth/feature-policy.ts
  - packages/system/src/migrations/hub/2026-12-05-feature-grants.ts
  - packages/addon-admin-ui/src/components/permissions/PermissionTree.tsx
  - packages/addon-admin-ui/src/pages/system/Permissions.tsx
---

# Authentication

How a browser becomes a session, and what decides each step. Decisions:
[D712](../decisions/adr-0712-a-session-jwt-is-minted-in-one-place-from-the-user-record-as-it-is-now.md)
(one session mint),
[D777](../decisions/adr-0777-an-auth-providers-only-enable-is-its-capability-toggle-on-identity-authentication.md)
(one enable per provider),
[D782](../decisions/adr-0782-an-oidc-identity-signs-in-only-the-user-who-linked-it-from-their-own-session.md)
(OIDC by explicit linking),
[D791](../decisions/adr-0791-an-sso-sign-in-returns-to-the-origin-it-started-at-and-runs-in-a-popup.md)
(same-origin return, popup),
[D809](../decisions/adr-0809-the-client-address-comes-from-forwarding-headers-only-through-a-trusted-proxy-and-every-auth-limit-keys-on-it.md)
(real client address, rate limits),
[D810](../decisions/adr-0810-an-sso-login-bridge-is-single-use-and-bound-to-the-browser-that-started-the-sign-in.md)
(single-use, browser-bound bridge),
[D811](../decisions/adr-0811-creating-an-external-identity-link-is-hub-internal-and-on-no-wire.md)
(hub-internal surface),
[D812](../decisions/adr-0812-every-session-token-belongs-to-a-server-side-login-session-checked-on-every-verify.md)
(login sessions),
[D813](../decisions/adr-0813-sensitive-self-service-actions-need-a-fresh-re-authentication-not-just-a-session.md)
(re-authentication),
[D814](../decisions/adr-0814-a-direct-login-from-an-operator-listed-trusted-network-may-skip-the-second-factor-never-through-a-proxy.md)
(trusted networks),
[D815](../decisions/adr-0815-there-is-no-email-login-the-magic-link-method-is-removed.md)
(no magic link),
[D816](../decisions/adr-0816-an-ops-script-acts-as-admin-only-through-an-admin-token-created-with-re-authentication-expiring-within-90-days-and-audited-on-every-use.md)
(admin tokens, superseded by D892),
[D817](../decisions/adr-0817-a-credential-mint-with-no-caller-is-deleted-not-kept.md)
(no dead credential mints),
[D855](../decisions/adr-0855-device-certificates-as-a-login-method-and-the-app-login-handoff.md)
(device certificates, step-up enrollment, typed refusals),
[D892](../decisions/adr-0892-one-token-format-permissions-are-scopes-and-one-verifier-and-one-matcher-decide-every-request.md)
(one token format, permissions as scopes; superseded by D895),
[D895](../decisions/adr-0895-there-is-one-token-and-no-other-bearer-format-a-share-link-is-a-token-and-only-a-login-session-becomes-a-session.md)
(one token and no other bearer; a share link is a token; only a login session becomes a session).

## The pieces

| Piece | Where | Role |
|---|---|---|
| `local-auth` | `packages/system/src/builtins/local-auth/` | Users, passwords, TOTP, linked external identities, login sessions, the auth audit (tokens are the hub's `core-auth` `credential-tokens`). Owns `user-management`; the operations no wire may reach are its hub-internal surface (`UserManagementInternal`, D811). |
| `auth-oidc` | `packages/addon-auth/src/oidc/` | One OIDC flow per IdP connection (`/<id>/start`, `/<id>/callback`). Connections are `oidc-provider` records of the addon, exposed as `integration-instances` of the `login-method` function (D1013) and listed by the shared instances table on Identity → Authentication. The operator types the id once (immutable); a switched-off connection offers no login button; the client secret is a keychain view. |
| `auth-webauthn` | `packages/addon-auth/src/webauthn/` | Passkeys: passkey-first sign-in, or an opted-in second factor. |
| Session mint | `server/backend/src/auth/session-mint.ts` | The only place a session JWT is signed — always from the user record as it is now, always for a login session (`sid`). |
| Session check | `server/backend/src/auth/hub-sessions.ts`, `core/auth/auth.service.ts` | `AuthService.verifyToken` asks the login session behind every session-grade token. |
| Client address | `server/backend/src/auth/client-address.ts`, `auth-network-policy.ts` | The real client behind a trusted proxy; trusted networks. |
| Limits | `server/backend/src/api/core/auth-limits.ts` | Per address, per account, per user. |
| SSO finish | `server/backend/src/auth/sso-finish.ts` | `/api/auth/sso/finish`: a verified bridge → session, challenge, refusal or link. |
| Provider gate | `server/backend/src/auth/auth-provider-gate.ts` | Is this auth addon disabled on Identity → Authentication? |

## Enabling a provider

Identity → Authentication lists every provider of `auth-provider` (login
providers) and `user-passkeys` (passkeys) with ONE Enable/Disable toggle. That
toggle is the provider's only enable; addons carry no private `enabled`
setting. The hub asks it (`isAuthAddonDisabled`) wherever a login is offered or
completed: `auth.listLoginMethods` drops the methods of a disabled addon, and
the SSO finish refuses its bridges.

## Signing in

1. **Password** — `auth.login` validates through `user-management`.
2. **Passkey first** — `auth.passkeyLoginBegin` / `passkeyLoginFinish`.
3. **OIDC** — the addon mints a bridge through `sso-bridge` and redirects to
   `/api/auth/sso/finish`. The bridge names an identity
   `oidc:<instance>:<sub>`; the finish looks up the user it is LINKED to
   (`findUserByExternalIdentity`) and refuses an unlinked one with
   `/login#error=sso-not-linked`. (Magic link is gone, D815: a bridge naming
   it is not a login bridge.)

After any primary method the user owes their enrolled second factors
(`auth/second-factors.ts`): TOTP when enrolled, a passkey when enrolled and
opted in (never after passkey-first). A password login answers with a
challenge token; the SSO finish puts the same challenge in the login page's
fragment (`#challenge=…&factors=…`) and the page resumes at the factor step.

**Trusted networks (D814, opt-in).** When `auth.trustedNetworks` lists CIDRs, a
login whose real client address is inside one AND that did not come through a
proxy, known to the hub or not, skips the factors it would owe — password, passkey-first and the SSO
finish alike. Through the tunnel, the public origin or any trusted proxy
(loopback included) it never skips. Each skip is an `auth_audit` row
(`second-factor-skipped`); a skip that cannot be audited does not happen.

## The first administrator (D1141)

A fresh hub has no user: nothing seeds one. While no administrator exists the public
`auth.onboardingStatus` answers `{ needsAdmin: true }` and the admin UI shows the
first-administrator form instead of the sign-in. `auth.createFirstAdmin({ username,
password, refreshable? })` (credential tier) creates an active administrator with a
password, makes it the break-glass holder and answers a session like `auth.login`.
It works only while no administrator exists and is atomic (`UserManager.createFirstAdmin`
serializes the check and the write); a later or concurrent call is refused with
`auth.onboarding-closed`. A hub seeded before D1141 keeps `admin` and its forced
first-sign-in change; with any administrator `needsAdmin` is false.

## The client address and the limits

A tunnel connector dials the hub from the hub's own host, so the socket peer of
every internet request is the hub itself. `resolveClientAddress`
(`auth/client-address.ts`) is the one function that says who the client is, for
HTTP and WebSocket requests, the audit log, the limits, the second factor, the
LAN-only answers and the WebRTC classification
(D809, [D1276](../decisions/adr-1276-a-relayed-request-from-an-unknown-proxy-is-never-the-home-network.md)):

| The request | Client address | Home network? |
|---|---|---|
| no forwarding header, any peer but loopback and the listed proxies | the peer | yes, if the peer is |
| from a known proxy: loopback (the hub's own tunnels dial it there) or `auth.trustedProxies` | the right-most `X-Forwarded-For` hop that is neither a known proxy nor the hub's own address | never skips the second factor; LAN-only answers only when every hop is a home address |
| any forwarding header (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `Via`, a tunnel provider's own) from any other peer | unknown; the peer is what gets logged | never |

`X-Forwarded-For` is the only header read as an address. A tunnel provider's own
client header only counts as a sign that the request was relayed.

**Your own reverse proxy.** Add its address (as the hub sees it) to **Trusted
reverse proxies** in the sign-in policy of the Authentication page, and have it
send `X-Forwarded-For`. Until then the people behind it are treated as coming
from outside: they sign in with the second factor even at home, and the audit
log shows the proxy's address. The hub writes one warning per address in the
`client-address` scope, naming the address to add. Listing the proxy gives the
hub the real client; it does not bring the trusted-network exemption back, which
is only for requests that reach the hub directly. The forwarding header is how the
hub recognises a relayed request, so never configure the proxy to remove it.

Do not list an address that devices connecting directly show too, such as the
gateway of a container network: the hub would believe the forwarding headers of
every one of them. Give the proxy an address of its own first.

Limits count by `ClientAddress.limitKey`: the client address, and for IPv6 its
/64. Behind a proxy the hub does not know it is the proxy itself when that is on
a public address, else one of a fixed number of groups of that proxy, so people
behind it do not all share one count. An addon route gets the same key in
`x-dominevo-client-key`, which only the hub can write.

| Bucket | What | Limit |
|---|---|---|
| per address, credential | `login`, `createFirstAdmin`, `loginVerifyTotp`, `loginVerifyPasskey`, `passkeyLoginFinish`, `exchangeSession`, `redeemHandoffCode`, `refreshSession` | 10/min |
| per address, ceremony | `loginBeginPasskey`, `passkeyLoginBegin`, `onboardingStatus`, `beginExternalLink` | 30/min |
| per address, routes | `/api/auth/sso/finish`; addon routes with `rateLimit: 'auth'` (OIDC `/start`, `/callback`) | 30/min |
| per account, failures | wrong password / TOTP / passkey / re-authentication | 20 per 15 min, checked before the secret |
| per user | `beginExternalLink` 5/min; `reauthenticate` 10/min | |

## Sessions (D812)

Every login opens a row in `login_sessions` (local-auth) and the session JWT
carries its id as `sid`. `AuthService.verifyToken` asks the row on every
verify of a session-grade token; an open WebSocket re-checks it on every call
(`ctx.sessionLive`).

| | Refreshing client (`refreshable: true`) | Legacy client (one release) |
|---|---|---|
| Access token | `auth.accessTokenExpiry`, default 2 h | the whole session |
| Renewal | `auth.refreshSession({ refreshToken, retryKey? })` — rotates the `csr_` token, slides the session | `createHandoffCode` + `redeemHandoffCode` (`purpose: 'renew'`) — same session, slides |
| Session lifetime | `auth.tokenExpiry` ("Session lifetime", default 30 d), sliding | same |

- A rotated-out refresh token presented after a 30 s grace (two tabs) revokes
  the session (theft).
- **A renewal whose answer was lost** is repeated with a retry key:
  `auth.refreshSession({ refreshToken, retryKey? })`, 32 random bytes in
  base64url (exactly 43 characters), stored by the client before it asks. The
  same token with the same key gets the SAME new refresh token each time, with
  no time limit and also across a hub restart, until that new token has renewed
  once; after that the old one is `unknown` and ends nothing. With another key,
  or none, the 30 s rule above holds. The new token is derived from the key and
  never stored: the row has a salt and a hash of the key (`retrySalt`,
  `retryKeyHash`). With a key, a row that cannot be written is a server error
  (try again), not a 401. Clients that send no key see no change. Each repeat
  is logged at info with the session, the user and the time since the renewal.
  The client's duties: take the key from a cryptographic random source; make a
  new one for every renewal, and send the same one only to repeat that renewal;
  keep it in the same secure storage as the refresh token; delete the replaced
  token and its key as soon as the new token is stored. Whoever holds both can
  get the new token until it is used.
- `auth.logout` revokes this session; `{ everywhere: true }` all of the user's.
  `listOwnSessions` / `revokeOwnSession`; admins `listSessions` /
  `revokeSessions`.
- `changeOwnPassword` keeps this session and ends the others
  (`UserManagementInternal.setPassword`); an admin password reset ends all;
  deleting a user ends sessions, OAuth links, the TOTP row and sign-in links in
  one call, and removes what is personal to them (account preferences, dashboards,
  notification rules, weather places, AI accounts). What is left is written down first and repeated until it
  ends, also after a restart (`person-removals.ts`, [D1320](../decisions/adr-1320-a-person-links-an-ai-account-of-their-own-and-only-their-conversations-use-it.md)); a token whose subject is gone is refused at its next verify.
- **Revoking ends what the session holds.** Every revoke path of the table
  (`revoke`, `revokeAllForUser`, `revokeByCredential` — logout, sign out
  everywhere, admin revoke, password change or reset, user deletion,
  credential revoke) announces the ended ids on the session-revocation bus
  (`packages/system/src/auth/session-revocation-bus.ts`). The hub's
  `SessionConnections` (`server/backend/src/auth/session-connections.ts`)
  closes exactly those sessions' tRPC WebSockets with **close code 4401, reason
  `session-ended`**, and closes the WebRTC sessions (live and recorded
  playback ride `webrtc-session`) their calls opened, logging the counts and a
  `tags: { deviceId }` line per media session. A socket whose bearer resolves to
  nobody (revoked, expired) is closed the same way at connect rather than left
  open as an anonymous principal. Other sessions, even of the same user, are
  untouched.
- A token without `sid` (minted before sessions) is accepted until the user's
  cutoff — any revoke-all moves it.
- Clients: the SDK's `SessionKeeper` refreshes before expiry and reports only a
  hub refusal as sign-out; admin-ui keeps the refresh token beside the access
  token (`dominevo_admin_refresh`) and re-mirrors the cookie on each refresh.
  The viewer app (`viewer/src/auth/refresh-session.ts`) keeps the refresh
  token per server in the platform secure store and renews before expiry, on
  resume and on UNAUTHORIZED. A viewer session without a refresh token moves
  itself to a refreshing one (a `new-session` handoff redeemed with
  `refreshable: true`) and logs the old one out, so retiring the legacy
  `renew` path signs out only installs that have not run the new viewer.
- Handoff codes: `purpose: 'renew'` (default) continues the minting session;
  `'new-session'` (native sign-in, browser handoff) opens a separate one.
- Refresh tokens are opaque: a signing-key rotation no longer ends refreshing
  sessions. Ending sessions is revocation.

## A terminal signs in by approval (D988)

A shell with no TTY (an assistant's, a service) cannot prompt, and a password
typed into it is refused. `dominevo login <host>` there (or `--browser`) runs a
device flow: `auth.cliLoginBegin` returns an 8-character code and a `cda_`
device secret; the CLI prints the URL (`/approve`) and the code on separate
lines, opens the browser only with `--open`, and polls `auth.cliLoginPoll`
(ceremony limiter, 30/min) with the secret, which never leaves its memory.

The operator opens `/approve` in the admin UI, types the code (no `?code=`
prefill), sees the requester's address, client and age, and approves; approval
needs a fresh authentication (D813). The poll then mints one refreshable session
through `createSessionMinter` with method `cli-approval`, and the entry is gone.
`CliApprovalService` keeps secrets and codes hashed, single use, five minutes,
bounded (200 pending, 5 per address). "Pending terminal sign-ins" on the
sessions page lists open requests, without codes, with a "Not me" button.
The approval page shows the terminal's address next to the approver's own (a
mismatch is flagged), the User-Agent the hub saw, and the self-reported name
marked unverified. The session stays refreshable like every CLI session. When
the table is full the oldest request of the busiest address is evicted; approve,
deny and the mint log `requestId`, address and client, never the code or secret.

The assistant tools `setup_login` / `setup_login_wait` wrap the same flow and
return only the URL, the code and a status. `dominevo mcp update` and
`rollback` switch the installer's managed layout and never touch `~/.dominevo`.

## Device certificates (D855)

A phone can stay signed in through a certificate whose private key never
leaves it. The hub signs the device's public key under a third CA (EC P-256,
key `secret://system/global/deviceCaKey`, certificate `cluster.deviceCa`),
registers it in `device_credentials` (local-auth) and accepts, as a login,
an ECDSA signature over `dominevo-device-cert-v1 / login / <origin> / <nonce>`
(`auth.getDeviceChallenge`, `auth.loginWithDeviceCertificate`). The session is
the normal one, with `method: device-certificate`, the credential id on the
session row and in the JWT (`cid`).

- **Enrolling**: an admin's one-shot QR code (`deviceCredentials.startEnrollment`
  → `auth.completeEnrollment`), or the user's own device (`auth.enrollSelf`)
  with a single-use **step-up proof** minted by signing in again
  (`deviceEnrollProofFromReauth` / `deviceEnrollProofFromHandoff`); a hub-wide
  setting turns self-enrollment off.
- **Revoking** (admin, owner, or the device itself, signed) ends the
  credential's sessions and, independently, `SessionMinter.refresh` refuses
  any session whose credential is not active.
- **Refusals** are typed (`DeviceRefusalReason`); only `revoked`,
  `unknown-credential` and `user-gone` are definitive, and the app deletes its
  key after three consecutive definitive answers, never on a transport error.
- The app login handoff gained PKCE S256 and a bound `state` (mandatory for
  `new-session` and `step-up`); the `step-up` purpose yields a proof, never a
  session, and is minted only by a leg that just authenticated (a single-use
  re-authentication, or a sign-in at most 120 s old).
- A session minted from a credential session inherits the credential; an admin
  password reset revokes every credential of the user.
- The Identity -> Certificates inventory (`certificates.*`) shows the HTTPS leaf per
  node (agents serve a hub-issued leaf on their API port, D856), the mesh CA and each
  node's recorded mesh leaves, and renews or revokes them (`transport.md`).
- The admin UI is `pages/system/Certificates.tsx` (cards under
  `components/certificates/`): paired devices with "Pair a device" (QR of the
  one-shot link), the device CA, HTTPS per node (Renew is off for an
  operator-uploaded hub certificate, with the reason) and mesh leaves (a failed
  renewal names its stage; revoke confirms the node must re-join). "My devices"
  on My access lists the caller's own. The login page keeps the
  `device-certificate` arm hidden: no web enrollment path exists, so the server
  still advertises `clients: ['native']` only.

## Re-authentication (D813)

`auth.reauthenticate({ password } | { passkeyResponse })` (passkey options from
`auth.reauthBeginPasskey`) answers a 5-minute proof (`kind: 'reauth'`, never a
bearer) bound to the user and the session. `beginExternalLink`,
`disableOwnTotp`, `removeOwnPasskey` and `auth.mintToken` of `'*'` take it as
`reauthToken` and refuse without it. Admin-ui: `useReauthPrompt`
(`components/auth/ReauthDialog.tsx`); the passkey widget confirms inline.

## Tokens: one format, permissions are scopes (D892, D895)

Every bearer — a session JWT, an account link, a token — is turned into ONE
principal by the verifier (`server/backend/src/auth/credential-verifier.ts`):
`{ subjectId, scopes, isAdmin, credentialId, auditTag }`, `isAdmin` meaning
`scopes` holds `'*'`. tRPC, addon routes and data planes, uploads and
`/api/auth/whoami` all authorize through the one matcher
(`authorize()` in `packages/system/src/auth/authorize.ts`, D1127) on those scopes; nothing reads the credential's
kind. There is no other bearer: the pre-D892 opaque admin, scoped and
share-view formats authenticate nobody (401 everywhere, D895), and the guard
`scripts/check-no-legacy-token-prefix.ts` keeps their prefixes out of the code.

| Credential | Scopes |
|---|---|
| session JWT, admin | `'*'` |
| session JWT, non-admin | the user's live scopes + `addon-routes` |
| `oauth-access` link (its user must exist) | its grant |
| token, admin subject | its row's scopes |
| token, non-admin subject | its row's scopes cut to what the subject holds now |

**Minting.** `auth.mintToken({ scopes, expiresIn, label, reauthToken?, subjectId? })`
— from a login session; never more than the caller holds; `'*'` needs an
admin and a fresh re-authentication (D813) and acts for the admin who mints it;
`addon-routes` is an admin's only; a share-view grant with talk-back needs
talk-back on every camera; an admin may name another `subjectId`. An account
link (Home Assistant) may mint only a lone share-view grant, and never becomes a
session: handoff codes, terminal sign-in approval, re-authentication, device
enrollment, passkeys, two-factor, the password, linked sign-in accounts and the
own-sessions calls all go through `assertRealUserSession`
(`server/backend/src/api/core/real-user-session.ts`), which asks for a login
session (`interactive`) and logs each refusal. At most 90 days;
`'never'` only for a lone share-view grant. The token is a JWT `{ kind:
'credential', sub, jti, scopes }` signed with the audience
`dominevo:credential`, with a `core-auth` `credential-tokens` row (hashed
`jti`, label, scopes, the one expiry, last use, revoked) read on every verify,
so a revoke applies at once. The hub's raw session verify refuses that
audience: a token can never pass for a person's session (the session cookie,
the OAuth consent page, `/api/embed-auth`, health, backups).

**The steps of a login are on no route (planning#1625).** On `user-management`,
`validateCredentials`, `setupTotp`, `confirmTotp`, `verifyTotp`, `oauthIssueCode`,
`oauthExchangeCode` and `oauthRefresh` are `internal: true`: the login legs and
`/api/oauth2/*` call them in process, and those callers own the rate limit, the lockout,
the consent and the client checks. Every other method of the capability is for an
administrator. `oauthVerifyAccessToken` stays on the router because addons that serve an
account link call it through `ctx.api`, a path that carries no session and passes no
router gate. For the same reason `internal: true` keeps a method off the router and not away
from the addon code of the hub, which is trusted. **Another node is not**: a paired agent is
refused every method of the capabilities that decide who can sign in, except the few it was
granted (`server/backend/src/core/moleculer/agent-sign-in-grant.ts`,
[D1266](../decisions/adr-1266-another-node-is-refused-the-sign-in-capabilities-unless-a-method-is-granted.md)).
No method of the capability answers a password hash.

**What the audit says about a sign-in handed over.** `handoff-code-minted`,
`handoff-code-redeemed` and `passkey-enrolled` are `auth_audit` rows with the user, the
address, the client and the id of the session or passkey, never a code
(`server/backend/src/auth/sign-in-audit.ts`). A redeemed code's row is about the session that
asked for it and names the one it opened in `detail.openedSessionId`; a renew and a step-up open
none. A passkey an administrator registers through `userPasskeys.finishRegistration` writes the
same row, about the user, with the administrator in `detail.by`
(`server/backend/src/auth/passkey-enrolled-audit.ts`). A row that cannot be written is logged and
does not stop the sign-in.

A share view minted by an account link is NOT revoked with that link, and its row does
not name the link.

**A share link is a token** whose only scope is a share-view grant
(`grid-view` or `events-view`, the cameras, optionally talk-back). There is no
share-link route: clients use `auth.mintToken`, find their token with
`auth.listTokens({ label })`, renew it in place with
`auth.extendToken({ id, expiresIn })` (owner or admin, the mint's lifetime
rules), and revoke it with `auth.revokeToken`. `auth.listTokens` lists label,
scopes, `createdAt`, `expiresAt`, `lastUsedAt`, `lastUsedFrom`,
`lastUsedClient`, `useCount` (the last request's address and client, and how
many requests the token has carried), `revokedAt`; an account link
sees, extends and revokes only share links. `auth.revokeCredentials` (no
`kind`) revokes by credential id in bulk. Every credential kind (login
session, token, linked app) records its last use through one in-memory usage
recorder, persisted at most once a minute and on shutdown, and leaves one
`credential-used` audit row per credential per 5-minute window of activity,
plus one at once when its address or client changes
(`listAuthAudit({ credentialId })`). A WebSocket counts once per connection.
Historic `admin-token-used` rows stay until the 90-day retention drops them.

The admin UI has one Tokens list (Identity → Tokens & sessions → Tokens, and
"My tokens" on My access) showing each token's scopes, and one Create token
dialog: Scopes, View link (cameras, grid or events, talk-back) or All
permissions, a label, and an expiry preset.

**One credential for every tool.** There is ONE token format; only the set of
permissions differs (an admin session can do everything). Run
`dominevo login <host>` once: it stores the login JWT, its refresh token (`csr_…`)
and `expiresAt` in `~/.dominevo/<host>_<port>.json` (0600). The CLI, `scripts/hub/hub.mjs`,
the operator scripts (`scripts/hub/credentials.mjs`) and the MCP all resolve the
credential through `resolveCredentials` / `resolveFreshCredentials`
(`packages/develop/src/hub`): that session, and nothing else (D1101): `--token`,
`--token-file` and `$DOMINEVO_TOKEN` were removed, and a removed flag fails with a
message that says `dominevo login`. Guards `check-single-client-login` and
`check-no-token-file-lookup`; the how-to is the `hub-access` skill. A session with less than 60 s left is renewed over HTTP with
`auth.refreshSession` before use, and a 401 renews it once and retries once; a
refusal says `run dominevo login`. The permission tier is read from the token's
CLAIMS (an admin JWT is admin); a token whose claims it cannot read is
classified by asking the hub (`GET /api/auth/whoami`), never by its shape. The MCP never mints or asks for a password: when the credential is not
admin its ops tools answer with the exact command to run (`dominevo login`, or the
checkout-local form when the binary is not on PATH).

## A person is an admin or a list of grant items (D1130)

A non-admin person holds ONE grants row in their scopes: `{ type: 'grants', items }`, where an
item is `device` (the device and its children), `all-devices` (also devices added later) or
`app` (one addon's user functions). A set that holds it is decided by it alone.

- **What:** every cap method has a label, `METHOD_ACCESS_MAP[path].role`: `public`, `admin`,
  `device` (a read or actuation of one device), `baseline` (a system method every person's app
  needs) or `{ feature }` (a feature id, planning#921). A person reaches `device` and `baseline`
  methods, and a `{ feature }` method only while that feature is effective for them (the app
  root `app:<id>` of its addon included; a refusal names the feature). Names in events are shown to
  anyone who sees the event, so the reads that resolve a face or plate in an event are baseline.
- **Where:** a `device` item covers the device and its ancestors' children (the ancestor walk);
  unknown parentage fails closed; `all-devices` covers every device.
- **How it is checked:** `checkScopeAccess` (`packages/system/src/auth/scope-access.ts`)
  checks the label and every named device. An addon page, an `authenticated` addon route and a
  `protected` custom action follow the `feature` they declare; one that declares none is admin only. The enumeration projection, the event firehose,
  the addon page list and share-link minting ask the same matcher.
- **Stored as:** `userManagement.setUserAccess({ userId, access })`, with `access` either
  `{ kind: 'admin' }` or `{ kind: 'grants', items }`. Tokens and account links keep their
  capability rows, cut to the live grant (D895). A person's token may carry a cap of
  `PERSON_MINTABLE_CAPABILITIES` whose admin methods are all mounted behind the admin gate
  (`METHOD_ACCESS_MAP[path].adminGate`, D1240); role `admin` alone does not say so. After boot the
  stored phone and watch credentials are rewritten to what a mint gives now
  (`device-credential-rescope.ts`).
- **Migration:** `hub/2026-12-04-person-access-grants` converted every D921 viewer row once;
  its ledger note lists each user before and after.
- **Retired per-user fields:** `allowedDevices` / `allowedProviders` no longer exist on a user.
  `hub/2026-12-09-retire-allowed-devices` turned each legacy `allowedDevices` map into `device`
  grant items once (a user who already had grants keeps them; unresolvable entries are named in
  the ledger note; `allowedProviders` was never enforced and is dropped). `createUser` /
  `updateUser` refuse either field with an error naming `setUserAccess`. The notification centre
  asks `auth.usersWhoSeeDevice` — the same `deviceAccessOf` matcher the API enforces — and an
  unreadable answer notifies admins only, never everyone.

Grant sets without a grants row are decided as before: the HA, Alexa and Google links, share
links and tokens. `auth.me` reports `scope.role` (`admin | grants | scoped`) and `scope.apps`.
The guards are `check-method-roles` and `check-method-tiers`.

## Feature permissions (D1132)

A feature is a named permission an addon declares and a method names. It is the unit an admin
grants or revokes; the four fixed labels (`public`, `baseline`, `device`, `admin`) stay as they are.

- **Declare:** a cap lists its features in `features:` on the `*.cap.ts` that owns the methods.
  Each entry is `{ id, app, label, description, defaultRoles }`; `id` is a dotted id declared once
  cluster-wide, `app` is the addon's app id, `defaultRoles` is `admin` and/or `viewer`. Codegen
  (`npm run codegen`) writes every declaration into `FEATURE_CATALOG`.
- **Opt in:** a method sets `role: { feature: '<id>' }`, or the cap sets it as the default `role`
  for all its methods. A non-admin method with no feature is refused by `check-method-roles`. An
  addon page, an `authenticated` route or a `protected` custom action names its feature the same way.
- **Resolve:** `resolveEffectiveFeatures` (`packages/types/src/auth/features.ts`) decides per
  feature, first match wins: the person's user override, then the role override, then the
  feature's `defaultRoles`. Then every feature whose app root `app:<appId>` is not held is dropped.
  An admin holds the whole catalog. An override naming an uninstalled feature is kept and inert.
- **Only what was picked:** a person whose grant items hold `{ kind: 'only-granted-features' }`
  holds the features and app roots granted to them by name and nothing else: the role override
  and `defaultRoles` are not read for them, so an app or a function installed later stays off
  until an administrator grants it. The item is written with `userManagement.setUserAccess`
  beside the `feature` items; a person without it resolves as above, and an admin cannot carry it.
  `auth.me` sends the resolved list and the viewer gates by id; the hub checks it on every call,
  and a refusal names the feature that was missing. A feature method with a `deviceId` is also
  checked against the person's device grants.
- **Edit:** the admin UI shows the same tree from the catalog in two places: Identity → Permissions
  (role overrides, for every viewer) and the per-user access modal (user overrides, each row
  `default`, `granted` or `revoked`).
- **Migration:** `hub/2026-12-05-feature-grants` rewrote the D1130 `app` items once. `pipeline-analytics`
  became four analytics features, `media-library` became `media.library` plus the `app:media` root,
  and any other addon's item was dropped and named in the ledger note.
- **Default-on device feature:** `device.remote` is held by admin and viewer by default. Its
  `remote.getLayout({ deviceId })` gives the viewer the button layout and
  `mediaPlayerCommands.describe` the roles that resolve; `remote.getConfig`, `remote.setConfig` and
  `mediaPlayerCommands.getCommands`/`setCommands` stay admin.

## Addon route and custom-action tiers (D1126)

An addon route or `ctx.dataPlane.serve` plane declares `access`; a custom action
declares `auth`. For an `addon-route` or `custom-action` target,
`authorize` (`packages/system/src/auth/authorize.ts`) reads the principal's
`interactive` and `isAdmin`; a person session is `interactive && !isAdmin`.

| Tier | Person session (non-admin) | Admin | Non-person principal (token, agent, addon) |
| --- | --- | --- | --- |
| route `public` | no hub check; the addon verifies the request (signed link, token) | same | same |
| route `viewer` | admitted | admitted | admitted if its scopes carry addon-route access |
| route `authenticated` | refused | admitted | admitted if its scopes carry addon-route access |
| route `admin` | refused | admitted | admitted only with an admin grant |
| action `public` | admitted | admitted | admitted |
| action `viewer` | admitted | admitted | admitted |
| action `protected` (default) | refused | admitted | admitted |
| action `admin` | refused | admitted | admitted only with an admin grant |

A plane or action a client app fetches (live view, clips, thumbnails, the
notification center) is declared `viewer`; there is no allowlist. The guard
`server/backend/src/auth/__tests__/viewer-tier-declarations.spec.ts` makes
`authenticated` an explicit opt-in and checks the viewer app's calls when the
`viewer/` checkout is present (it names itself in the report when it is not).

### Recorded media and exports (D1274)

`viewer` on a plane says that a person may sign in, not which cameras they see. Recorded media also
declares a `deviceGate`: footage, stills, clips, detection pictures and exports follow the access to
their camera on every request, with the question the API method asks
([data planes](data-planes.md#recorded-media-asks-for-the-cameras-access-d1274)). An export belongs
to the person who asked for it (`ExportRecord.requestedBy`): administrators reach every export,
anybody else their own while they may view its camera, and an export with no requester is for
administrators. The hub cuts the People, Plates and export lists to the caller's cameras
(`gallery-row-projection.ts`).

A method whose rows belong to cameras its input does not name declares `callerReach`. The hub stamps
`caller.viewableDevices`, the devices this credential may view that media of, and the provider asks
`callerMayView` (`packages/types/src/capabilities/caller-reach.ts`). A token is judged on its own
reach, not on that of the person who minted it.

## Finding the hub for `dominevo login` (D838)

**Naming a hub.** `dominevo login <host>` is `dominevo login --server <host>`
and there is ONE login: `--admin` / `--admin-days` were removed (D895) and an old
invocation that still passes them prints a one-line warning ("one login, one token
— drop --admin") and logs in as usual; naming two different hubs is an error.
EVERY server input — the positional, `--server`/`-s`, `$DOMINEVO_SERVER`,
`$DOMINEVO_HUB_URL`, `scratchpad/.hub-url`, the "Enter an address…" prompt, and
`scripts/hub/hub.mjs --server` — goes through ONE parser,
`normalizeHubAddress` (`packages/develop/src/hub/hub-address.ts`), into
`https://<host>:<port>`: scheme defaults to https, port to 4443 (`192.0.2.50`,
`hub.local:4443`, `https://host`, `[fe80::1]:4443`). `http://` is refused with a
message — the hub API is https only. Never parse a server in a command.

**Not naming one.** `login` (and `dominevo discover`) lists the hubs announced over
mDNS (`_dominevo._tcp`, the hub's HTTPS endpoint) unioned with the hubs this
machine already knows (saved sessions, `$DOMINEVO_HUB_URL`,
`scratchpad/.hub-url`), reachable ones only. The picker is shown for one hub as
well as several — the found hub first (Enter accepts it), then "Enter an
address…" — because a hub that does not announce (an old build) would otherwise
be unreachable; a server given explicitly shows no prompt. None found is an
error pointing at `--server`. The mesh UDP channel is not consulted (D826
retired it). Details and the container requirement:
`docs/architecture/transport.md`.

**Which saved session a command uses.** With no server given: the session of
`$DOMINEVO_SERVER` if set and saved, else the most recently used one
(`lastUsedAt`, stamped when `deploy`/`dev`/`watch` use a cached session; a file
without it counts from `createdAt`). `dominevo whoami` with several sessions and
no `--server` lists them all (server, user, admin role) and marks
that default with `*`.

## Linking an OIDC identity

Only the user links, from My access → Linked sign-in accounts. The providers
offered are the enabled `redirect` login methods that declare `linkable: true`
on the `login-method` cap — `auth-oidc` sets it on every instance; the id is
never inspected. (The SSO finish still reads an `auth-oidc/<instance>` bridge
by its provider: that is the bridge format, and the allowlist that keeps
`oauth-*` tokens out — see the D782 amendment.)

1. `auth.beginExternalLink({ provider, reauthToken })` — after re-authentication
   (D813), the hub mints a single-use intent
   for `ctx.user` (`external-link-intents.ts`) and returns
   `/addon/auth-oidc/<id>/start?link=<handle>`.
2. The OIDC addon keeps the handle in its pending state (keyed by `state`) and
   puts it in the bridge as `linkIntent`. Like every bridge it carries a `jti`
   and the hash of the browser's `dominevo_sso_state` cookie (D810).
3. The finish resolves the intent, checks the provider matches, and requires
   the request's session COOKIE to name the intent's user; then it stores
   `(provider, sub)` → user in `user_external_identities` and redirects to
   `/system/my-access?linked=<provider>` (or `?linkError=`), under the hub
   mount. The link is written through the hub-internal
   `UserManagementInternal.linkExternalIdentity` — no wire can create one
   (D811).

**From the native app (D801).** The app's system browser holds no hub
session, so step 3's cookie check cannot hold. The app passes
`returnTo: 'dominevo://auth-callback'` (allowlisted by `APP_AUTH_CALLBACK_URLS`
in `@dominevo/types`, the same list the admin-ui login handoff reads). The
finish then PARKS the verified identity under a one-time `nlc_` code (60 s,
single-use, `native-link-completions.ts`) and 302s to
`dominevo://auth-callback?link=<code>` (or `?linkError=`) — never under the hub
mount. The app claims it with `auth.completeExternalLink({ code })` over its own
bearer; the router links only when the caller IS the intent's user, through the
finish's own link step. Started on the LAN or the public address alike: the
return goes to the app, not to an origin.

**Opening the account page in a browser (D801).** `auth.createBrowserHandoff`
returns `/api/auth/browser-handoff?code=…` (one-time, 60 s). The route opens a
new refreshing session for the code's user and 302s to `/login#token=…&next=/system/my-access`
— the fragment admin-ui's auth boot consumes — so the native app can send the
operator to the passkey enrolment in the system browser, signed in. D1094
amends this: the mint takes a destination, `account` (the default, the page
above) or `admin` (the fragment carries no `next`, so the Admin UI opens at
its root). The viewer app uses `admin` to show the Admin in a WebView. Each
child session a code opens is tied, in memory, to the session that asked, and
`auth.logout` of that session revokes them; a hub restart forgets the tie.

One identity maps to one user (the row id is the identity); a user may link
several providers; deleting the user deletes its links; a link whose provider
instance is gone stays listed as unavailable and removable. Admins see and
remove a user's links from Users → Sign-in links, and cannot create one.

## Where an SSO sign-in returns, and the popup

Which hub address each flow uses: [network](network.md#3-the-four-roles).

**Same origin (D791).** A sign-in returns to the origin it started at. `/start`
reads the request's origin (`X-Forwarded-Host` over `Host`,
`X-Forwarded-Proto`, the `X-Forwarded-Prefix` mount) and uses it only when the
hub ADVERTISES it — a Network-page row (detected or custom; never the app link
or loopback) or the `publicEndpoint` / `internal` / `appConnections` answer
(`packages/addon-auth/src/oidc/request-origin.ts`). A forged or unknown host
falls back to the public endpoint. The set of advertised origins also holds the
address book's `listenerOrigins` — where the hub's listeners really answer,
`https://<lan>:<httpsPort>` and, while LAN HTTP is on, `http://<lan>:<httpPort>`
(the rows show only the `http://` one then, so the https origin of the admin UI
would otherwise be refused and the D810 state cookie lost; D794 amendment).
Exact match only. The resulting `redirect_uri` is stored in
the pending state and repeated on the token leg; the callback 302s to the
ABSOLUTE `<origin><mount>/api/auth/sso/finish`, whose returns are relative and
so stay there.

| "Redirect URI override" | `redirect_uri` |
|---|---|
| empty (default) | `<advertised origin the sign-in started at>/addon/auth-oidc/<id>/callback`, else the public endpoint's |
| set | exactly the override — it pins ONE origin for every sign-in |

So register one callback per address users sign in from at the IdP, e.g.
`https://<lan-ip>:4443/addon/auth-oidc/<id>/callback` and
`https://<public-host>/addon/auth-oidc/<id>/callback`.

The IdP matches `redirect_uri` strictly: with LAN HTTP on, each LAN **https**
origin users open the admin UI at (`https://<lan-ip>:<httpsPort>`) must be
registered as a redirect URI too, not only the `http://` row the Network page
shows.

**OAuth completions share that page.** A broker sign-in or sign-out (Google), and a
refused account link (`/api/oauth2/authorize` asked by a browser), end on
`/sso-complete#return=oauth&status=success|error&addon=…&broker=…&reason=<code>`
(`oauthLandingUrl` / `parseOauthLandingFragment` in `@dominevo/types`;
`pages/OauthLanding.tsx`). The fragment carries a status and a reason CODE from a
closed list — never a token, a code or an error message; the page words the
code (en/it). A popup posts `dominevo:broker-oauth` to a same-origin opener and
closes; a full-page flow shows the result and returns by itself after a success.

**Popup.** The login page's redirect buttons and My access → Link run the flow
in a popup (`/start?popup=1`, then `/api/auth/sso/finish?popup=1`). The finish
lands the popup on `/sso-complete#return=login|profile&…` — the same fragment
(session / challenge / error) or link query the page return would carry. That
page (`pages/SsoComplete.tsx`, rendered by `main.tsx` without booting the app)
strips the fragment and `postMessage`s the outcome to `window.opener` with its
own origin as target; the opener (`lib/sso-popup.ts`) takes it only from the
window it opened, at its own origin, acks, and completes like the full-page
return (`finalizePasskeyLogin` + `goNext` for a session, the factor step for a
challenge, a refreshed list for a link). When that opener is unreachable
(D794 amendment) the popup falls through: a token-free "done" on the
same-origin `BroadcastChannel` `dominevo-sso` (a login first keeps its session
at the popup's origin; the opener reads it from its own storage); an opener at
ANOTHER origin — the IdP returned to a different hub address — gets a closed
popup on a successful link (it polls `popup.closed` and refreshes the list) or
an error shown in the popup; nobody at all: the full-page flow, as before. A
blocked popup or the native-app handoff sheet runs the full-page flow too.
`auth-oidc` logs `OIDC: sign-in returns to` per `/start` (`source`,
`returnBase`, `claimed`, `advertised`) — the line that says why a flow left
the origin it started at.

**Inside the desktop viewer window** the sign-in page runs at the hub origin in
the app's own window, so two shell rules apply
(`packages/desktop/src/role/window-open-policy.ts`, `webauthn.ts`). The SSO
popup is opened as a child window of the SAME session partition, without the
preload bridge, and stays there through the IdP hop so the callback can return
to its opener; any other http(s) link opens in the system browser. Platform
passkeys (Touch ID) work only after the shell calls `app.configureWebAuthn`,
which needs the signing team id stamped into the build; until then
`isUserVerifyingPlatformAuthenticatorAvailable()` is false, and the sign-in page
(inside the shell only) hides the passkey option instead of showing a button
that cannot finish. A hub reached by IP address cannot use passkeys at all
(the relying-party id must be a domain), so address the hub by hostname.

## The bridge is single-use and browser-bound (D810)

`/start` sets `dominevo_sso_state` (random, HttpOnly, Lax, path `/`, 10 min,
Secure over https) and keeps its SHA-256 in the pending state; the bridge
carries it as `browserBinding`, plus a `jti`. The finish requires the request's
cookie to match (constant-time), then records the `jti` (`used-bridge-ids.ts`,
10 min) and refuses a second use — so a stolen copy without the cookie is
refused without being burned. Refusals: `/login#error=sso-state`, or
`?linkError=state` for a link. Every finish clears the cookie and sends
`Referrer-Policy: no-referrer`; `bridge`, `code`, `state`, `challenge`, `link`
are masked in logged URLs.

## The native app signs in through its own hub flows (D858)

The viewer never opens the admin-ui login. Two hub flows end at the app's
custom scheme (`dominevo://auth-callback`, or `dominevo.dev://…` when the app
asks with the allow-listed `redirect`) with a one-shot handoff code, and set no
web session or cookie. The request is read by one function,
`parseAppFlowRequest` (`@dominevo/types`): `code_challenge` (S256, 43
characters), `code_challenge_method=S256`, `state` (`[A-Za-z0-9._~-]{1,256}`),
`purpose` (`new-session` | `step-up`), `redirect` (allow-list only).

- **OIDC**: `/addon/auth-oidc/<id>/start?app=1&…`. The addon keeps the app
  parameters in its pending state (never sent to the IdP; the IdP `state` is
  prefixed `a.`), signs them into the bridge as `claims.app`, and the callback
  goes to `/api/auth/sso/finish-app` (`sso-finish-app.ts`): the same bridge
  rules as `/sso/finish` (login bridge, provider enabled, D810 cookie binding,
  `jti` single use, linked identity only), then the handoff code bound to the
  app's challenge, state and purpose. `/sso/finish` refuses an `app` bridge;
  `finish-app` refuses one without. Every refusal is a 302 to the app with
  `error=` (`sso-not-linked`, `sso-state`, `second-factor-required`,
  `idp-error`, `idp-failed`, `state-expired`, …).
- **Passkey**: `/auth/app/passkey?…` is a standalone page (no admin-ui bundle,
  CSP by script hash, same origin) driving `POST /auth/app/passkey/begin` and
  `/finish`; the finish verifies the assertion through `user-passkeys` and
  answers `{ location }` at the app.
- **Step-up** (`purpose=step-up`): the code redeems only at
  `auth.deviceEnrollProofFromHandoff` for the same user and yields a proof. The
  authentication is the IdP login or passkey assertion that just ran; neither
  leg reads a session cookie. A user who owes TOTP is refused
  (`second-factor-required`) and uses the in-app password login.
- **`auth.listLoginMethods`** carries `app` on every arm: `{ kind: 'native' }`,
  `{ kind: 'browser', startPath }` or `null` (the viewer hides the method).
  It stays a bare array: every installed viewer parses it as one. The hub's
  name is the separate public `auth.getServerName` (D861), below.

**Confirmation before the code (D858 amendment).** A custom scheme can be
claimed by any app, so neither browser leg hands the app a code directly: both
end at `/auth/app/confirm` ("Sign in the Dominevo app as <user>?", CSP by hash).
The code is minted only when Continue POSTs the one-shot, cookie-bound token
(`app-confirmations.ts`, 120 s, burned by the first attempt); Cancel returns
`error=cancelled`. An OIDC step-up asks the IdP for `prompt=login&max_age=0` and
the callback refuses a missing or stale `auth_time` (`step-up-not-fresh`). The
OIDC pending states and WebAuthn challenges are bounded and refuse when full
(`too-many-requests`).

The hub pages of this flow (passkey, confirmation, refusals, and the OAuth2 consent screen) are all rendered by one shell, `server/backend/src/auth/app-page-shell.ts` (`renderAppPage`): theme tokens generated from `@dominevo/ui-library/theme/tokens` for light and dark, the admin login card and button look, the inlined brand logo, safe areas. Its stylesheet is inline and pinned in the CSP by a hash computed from the served string (`appPageCsp`). The addon-owned OIDC start redirects a refused request to `/auth/app/refused?reason=<code>`, which the hub renders; add a page by calling the shell, never by writing a new `<style>`.

Those pages speak English and Italian (D858 amendment). All prose is the `app.*` keys of the core `server` translation catalog (`packages/system/src/i18n/<lang>.json`, bundled, so it is there before anyone signs in), read through `app-page-strings.ts`; `resolveAppPageLang` picks the language: the app's optional `lang` query parameter (`en` | `it`, carried through the OIDC pending state, the bridge claim `app.lang` and the confirmation entry) wins, else `Accept-Language`, else English, and neither is ever echoed. Script-written texts reach the page as `data-s-*` attributes so the script, and its CSP hash, never vary by language. A page that needs a new sentence adds a key to BOTH catalogs (`npm run i18n:set -- --pkg packages/system app.<page>.<name> "<en>" "<it>"`); a translation the catalog lacks shows the English, a key neither has shows the key, both warned once. `app-pages-golden.spec.ts` pins every page byte for byte.

### `auth.getHubAddresses`: LAN facts only to a caller provably on the LAN (planning#1230)

Public and rate limited per real client (the ceremony tier). It returns the hub's origins by kind from the `local-network` roles. The public origins go to anyone; the LAN origins (`lanHttps`, `lanHttp`), `hubId` and `version` go only when `isLanCaller` (`api/core/hub-addresses.ts`) holds: the client address is known, classifies `lan` (Tailscale `100.64/10` is `vpn`, not LAN), and was either the socket peer itself or named by a forwarding header of a TRUSTED proxy (loopback or `auth.trustedProxies`). A proxy that forwards no client address resolves to its own address and gets none of them, so a reverse proxy outside `auth.trustedProxies` never leaks the hub's private addresses to the internet. The OIDC provider-refusal branch likewise consumes the pending state only for the browser holding the sign-in's state cookie.

### The hub proves which hub it is (D1313)

An app that knows a hub asks `GET /api/hub-proof?n=<nonce>&o=<origin>` at an address before it sends a
credential there, and checks the answer under the public key it keeps for that hub. The contract, with
what an app has to check, is the head of `packages/types/src/auth/hub-proof.ts`; every implementation
runs `@dominevo/types/hub-proof-vectors.json`.

| Answer | When |
| --- | --- |
| 200 `{ v: 1, keyId, alg: "ES256", ts, via, sig }` | the address is the hub's own and the caller came by the way it stands for |
| 400 `bad-request` | `n` is not 32 bytes in base64url, or `o` is not an origin in its one spelling |
| 400 `not-my-address` | to a caller at home: the hub does not list this address |
| 403 `wrong-way-in` | the hub does not speak for this address to a caller who arrived this way, or cannot tell how |
| 429 `rate-limited`, with `Retry-After` | too many requests |
| 503 `not-ready` | the hub is starting, or it cannot read its addresses now and has none at hand that prove this one |
| 503 `identity-unavailable` | the keychain does not give the key |

A refusal is `{ v: 1, error }`, always. `hub-proof-judge.ts` decides by the kind of address: home (from
home, directly), mesh (from the mesh or home, directly), public over https (from anywhere, if the way in
is known). A name counts as public over https when the hub's tunnel has it or when the operator entered
it. A caller who dials from an address of the hub or from its default gateway
(`server/backend/src/auth/default-gateways.ts`) is `other`: neither from home nor from the mesh.

The address book is read once when the API is up, and then behind the requests. A proof is given at once
from a book up to 60 s old; an address is refused only by a book read in the last 2 s
(`server/backend/src/api/health/bounded-reader.ts`).

The nonce makes an answer fresh; `ts` is the hub's clock, signed, and decides nothing.

`GET /api/hub-identity` gives the public key (`{ v: 1, keyId, alg, publicKeySpki, retired }`), and so
does `auth.getHubIdentity` to a signed-in caller (`null` while the key cannot be read). `retired`, the ids
of the earlier keys, is only for callers at home, on the mesh or signed in. `auth.getHubIdentity` alone
also says `homeThroughGateway`: `true` when calls from home were seen to come through the gateway and
none directly, `false` when one came directly, absent while the hub has seen none since it started
(`server/backend/src/api/health/hub-arrivals.ts`). It is no proof of anything. The link in the
QR code of an enrollment carries the fingerprint as `hk`: the app compares it with the key before it
sends the code.

What a restore does with the key (the archive holds the settings and the keychain's ciphertext, never
the master key):

| Case | The key |
| --- | --- |
| restore on the same hub, or on another one that has the master key | the one of the backup; apps notice nothing when it is the one they know |
| restore of a backup made before the hub had a key | a new one: the apps that knew the hub sign in again |
| restore without the master key | none while the keychain is locked; a new one after the keychain reset (D799), the old one is listed in `retired` |

### A web viewer on another origin signs in on the hub origin (D1114)

The hosted viewer cannot run WebAuthn (the relying party is the hub domain), so it opens `/auth/app/signin` on the hub with the D858 parameters and `redirect=https://<origin>/auth/callback`. `<origin>` must be exactly one of the viewer CORS origins (`CorsPolicy.viewerOrigins()`, D707): no wildcard, no other path, no query (`parseAppRedirect` in `@dominevo/types`). The page is standalone (hashed inline script, `connect-src 'self'`, `frame-ancestors 'none'`) and offers password with a TOTP or passkey second factor (`createFactorsOwed`, the same decision as `auth.login`), passkey-first and OIDC. It mints a PKCE/state-bound single-use handoff code and navigates to `<redirect>?code=&state=` (`?error=` on a refusal). The viewer then calls `auth.redeemHandoffCode({ code, codeVerifier, state, refreshable: true })` over CORS and receives an access and a refresh token. The page serves `dominevo://auth-callback` too, which is how a native app completes a passkey second factor. Only `new-session` is served here; a step-up stays native-only. OIDC for a web redirect needs the OIDC addon to learn the viewer origins and is not wired yet.


## The hub's name (D861)

The hub's human name is one `system-settings` row, `server.name`, edited on
System -> Settings (the `system-config` addon's Server section) or by the
first-login dialog, which both save through the same bootstrap form action (`saveBootstrapForm`,
`packages/system/src/builtins/system-config/bootstrap-form-actions.ts`), not through the scoped settings API.
`ServerNameSchema` validates every write (trimmed, 1-48 characters, no control
characters). Nothing writes it by itself: unset reads as the hostname without its
domain with `isDefault: true` (`resolveServerName`, `ServerNameReader`), and a
failed read answers that default and logs. It is served authenticated in
`system.info` (`serverName`) and public as `auth.getServerName`
(`{ name, isDefault }`, nothing else). In the admin
UI an ADMIN who signs in on an unnamed hub gets a "Name this server" dialog
(`ServerNamePrompt`): Save writes the name, Later dismisses it for the browser
session only.

A client that holds one hub address asks for the others through the public
`auth.getHubAddresses` (`{ hubId, version, lanHttps, lanHttp, public,
publicOthers }`, origins only). The kinds come from the `local-network` roles
through `hubOriginsOfBook`, the same derivation the mDNS TXT publishes; the LAN
fields are `null` unless the real client address (`AuthNetworkPolicy`) is
private, and a role the hub does not know answers `null`, never a made-up value.

## Approving a sign-in from another device (D1128)

A passkey bound to the public domain cannot run at a LAN IP. Where the second
factor screen would show the "open the domain URL" hint and the `local-network`
palette has a `publicEndpoint`, the screen shows a QR code, a link and a match
code instead (`SignInApprovalPanel`). `auth.startSignInApproval` takes the
password-passed `challengeToken` and a PKCE challenge and parks a one-shot
request (`SignInApprovals`, 120 s, in memory, bounded). The link,
`/auth/signin-approval?approve=<token>`, is a hub page on the public origin: it
shows the account, the requesting address and device, and asks the approver to
TYPE the match code shown on the asking screen (never displayed there) before
the passkey ceremony; a wrong code or a passkey of another user burns the
request. The approval is offered only when the `publicEndpoint` host is a
domain equal to or under a passkey `rpId` (never an IP or LAN address). The
screen polls `auth.pollSignInApproval` (needs the same PKCE challenge) and, on
`approved`, redeems the handoff code with its verifier through
`auth.redeemHandoffCode`. `refused` and `expired` are typed states. Without a
public origin the passkey can run on, the old hint stays.

## One audit record, rows kept by their owners (D1183)

Two caps carry "who did what". `audit-source` is a collection: an addon that acts keeps
its own audit rows in its own ledger and offers a newest-first page through `listAudit`
(local-auth adapts `auth_audit`, the keychain adapts its audit list, the media library
keeps its own 90-day kind). `audit` is a hub singleton owned by local-auth: `list`
(admin) fans out over the sources with `ctx.api`, merges by `at`, keeps one cursor per
source and names a source that did not answer in `unanswered`. It keeps no copy.
A source is added with a provider and a manifest line; an action writes its row where it
happens, a failed or skipped action included.

## Dashboards and who may open them (D1241)

`local-auth` provides the `dashboards` cap, next to the grants that share a dashboard
(`packages/system/src/builtins/local-auth/dashboards/`). A dashboard is one record: owner, revision
and the document. Sharing is the `sharing` cap with the kind `dashboard`, the one kind whose grants
carry a `level` (`view` or `edit`); a second grant to the same person replaces it. Only the owner or
an administrator shares or deletes.

- **Answers, not errors.** An invalid document, a refused device and a stale revision are answers
  of `create`, `update` and `duplicate`. The input schema does not judge the document, so the page
  can show why a save failed. A dashboard the caller may not open is `not-found`.
- **Devices.** Only a device whose use rose is judged, on the saver's own reach. The backend
  publishes that question to `local-auth` at start (`server/backend/src/auth/person-device-reach.ts`),
  answered by `authorize`. The answer is one of three: seen, hidden, not known. Not known means the
  hub's mirror does not hold the device yet (a start, a device just added). Then `create`, `update`
  and `duplicate` throw `system.dashboards-not-ready` and write nothing. A device that no longer
  exists is hidden once a read confirmed it (`server/backend/src/core/addon/confirmed-absence.ts`),
  and not known until then. A copy leaves out only a device that is hidden for sure. An
  administrator sees every device.
- **Cleanup.** Deleting a dashboard drops its grants, deleting a user deletes their dashboards
  (`countForUser` says how many first), and a boot sweep takes what a half-failed delete left. The
  sweep deletes a dashboard only when its owner is missing from two separate reads of the user
  list, and never on an empty list. A removed device leaves every dashboard, with the widgets that
  have no other device.
- **Limits.** One person owns at most 50 dashboards (`DASHBOARDS_PER_OWNER`); `create` and
  `duplicate` then answer `refused` / `invalid` with a message. A document over 256 KB, or with more
  entries than a dashboard can hold, is refused before it is read in detail.
- **Lists come from memory.** `list`, `countForUser` and the removal of a device use the index of
  headings, grants and devices, and open no document that does not name the device. Until the index
  is whole they throw `system.dashboards-not-ready`, never an empty list.
- **No device access yet.** A shared dashboard shows its document and opens no device. The index
  that will answer it is kept in memory, and `authorize` does not read it.
- **Administrators only, for now.** `dashboards` is an app feature, and the app that declares it
  ships later. Until then `authorize` refuses every dashboards method to a person who is not an
  administrator.
- **`dashboards.changed`** carries an id and a revision. It is a hint to read again. It reaches the
  owner, the people the dashboard is shared with and the administrators, whatever devices they see;
  after a revoke or a delete, the people who could open it before. It has no title.
