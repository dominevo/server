import { z } from 'zod'
// Canonical schemas — the local enum/scope duplicates that lived here got the
// cap-router types out of sync with `auth-records` once already. One source
// of truth, imported.
import { TokenScopeSchema, UserScopeSchema } from '../schemas/auth-records.js'
import { UserAccessSchema } from '../auth/user-access.js'
import {
  RawSecretMigrationInputSchema,
  RawSecretMigrationReportSchema,
} from './raw-secret-migration.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

const UserSummarySchema = z.object({
  id: z.string(),
  username: z.string(),
  isAdmin: z.boolean().default(false),
  /** The stored rows: nothing for an admin, or ONE grants row (D1130) — see `UserScopeSchema`. */
  scopes: z.array(UserScopeSchema).default([]),
  /**
   * True iff this user has a CONFIRMED TOTP enrollment. Surfaced on
   * `listUsers` so the admin Users page can render the "Remove 2FA"
   * action conditionally without firing one `getTotpStatus` query per
   * row. Self-service enrollment lives on the user's profile page.
   */
  totpEnabled: z.boolean().default(false),
  /** False for a person who signs in only through an identity provider (no password stored). */
  hasPassword: z.boolean().default(true),
  email: z.string().nullable().default(null),
  displayName: z.string().nullable().default(null),
  disabled: z.boolean().default(false),
  breakGlass: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
})

/**
 * The one username rule, for creating an account and for renaming one: trimmed, 1-128
 * characters, no control characters. Uniqueness is the provider's (same exact-match rule as
 * the sign-in lookup).
 */
export const UsernameSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  // eslint-disable-next-line no-control-regex -- a control character in a name is the thing refused
  .regex(/^[^\u0000-\u001f\u007f]+$/)

/**
 * A field that no longer exists on a user. A caller that still sends it gets this message, not a
 * silent drop: access is the scope model, set with `userManagement.setUserAccess` (planning#1067).
 */
const retiredAccessField = (name: string) =>
  z
    .undefined({
      error: `'${name}' was retired: grant access with userManagement.setUserAccess (scopes)`,
    })
    .optional()

const CreateUserInputSchema = z.object({
  username: UsernameSchema,
  /** Absent only together with `forIdpLinking`: the record exists for an identity provider to link. */
  password: z.string().min(6).optional(),
  /** Marks a passwordless record as meant for IdP linking; never an admin. */
  forIdpLinking: z.boolean().optional(),
  email: z.string().nullable().optional(),
  displayName: z.string().nullable().optional(),
  isAdmin: z.boolean().default(false),
  allowedProviders: retiredAccessField('allowedProviders'),
  allowedDevices: retiredAccessField('allowedDevices'),
  scopes: z.array(UserScopeSchema).optional(),
})

const UpdateUserInputSchema = z.object({
  id: z.string(),
  isAdmin: z.boolean().optional(),
  allowedProviders: retiredAccessField('allowedProviders'),
  allowedDevices: retiredAccessField('allowedDevices'),
  scopes: z.array(UserScopeSchema).optional(),
})

const OauthSessionSummarySchema = z.object({
  id: z.string(),
  userId: z.string(),
  username: z.string(),
  integrationId: z.string(),
  /** The instance the link was made for; `null` = the default instance. */
  instanceId: z.string().nullable().optional(),
  scopes: z.array(TokenScopeSchema),
  createdAt: z.number(),
  /** The last real use of an access token of this link; `null` = never used. A refresh is not a use. */
  lastUsedAt: z.number().nullable(),
  lastUsedFrom: z.string().nullable(),
  lastUsedClient: z.string().nullable(),
  useCount: z.number().int().nonnegative(),
  revokedAt: z.number().nullable(),
})

// ── TOTP / 2FA schemas ────────────────────────────────────────────────
//
// Setup returns the operator-visible secret (for manual entry) plus an
// `otpauth://` URL that authenticator apps consume as a QR-code payload.
// Recovery codes are deferred to a follow-up phase — the user record
// would need a separate `recovery_codes` collection.

const TotpSetupResultSchema = z.object({
  secret: z.string(),
  otpauthUrl: z.string(),
})

const TotpStatusSchema = z.object({
  /** True iff `confirmedAt != null` — a pending half-enrollment is reported as `enabled: false`. */
  enabled: z.boolean(),
  /** Null when no row exists OR the row is still pending confirmation. */
  confirmedAt: z.number().nullable(),
})

/**
 * user-management — singleton capability for user accounts.
 *
 * Every method on the router is `auth: 'admin'`. The methods that check or issue a credential
 * are `internal: true` (planning#1625): they are one step of a login or of an account link the
 * hub runs itself, which owns the rate limit, the lockout and the consent around them, so they
 * are on no route and no token reaches them. No method, internal or not, answers a password hash.
 *
 * Admin-only delegation — the subset check on `setUserAccess` is moot
 * because non-admins never reach these. If/when we open non-admin
 * delegation, structural caller-scope subset check goes inside the
 * provider.
 */
// ── External sign-in identities (D782) ────────────────────────────────
//
// An OIDC identity — `(provider, subject)`, e.g. (`auth-oidc/authentik`,
// the IdP's `sub`) — explicitly linked by its owner to ONE existing user.
// An OIDC login mints a session for the linked user and nobody else: there
// is no auto-creation, no email matching and no group mapping. One
// `(provider, subject)` maps to one user; a user may hold several.

const ExternalIdentitySchema = z.object({
  /** Login-method id of the provider instance, e.g. `auth-oidc/authentik`. */
  provider: z.string(),
  /** The IdP's stable subject (`sub`) for this account. */
  subject: z.string(),
  /** The verified `iss` of the IdP the identity was linked under — `sub` is unique only per issuer. */
  issuer: z.string(),
  userId: z.string(),
  /** What the IdP called the account at link time (username / email) — display only. */
  label: z.string().optional(),
  linkedAt: z.number(),
})

const ExternalIdentityKeySchema = z.object({
  provider: z.string().min(1),
  subject: z.string().min(1),
})

export const userManagementCapability = {
  name: 'user-management',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** List every user account. */
    listUsers: method(z.void(), z.array(UserSummarySchema), { auth: 'admin' }),
    /**
     * Read-only: does an admin account still carry the first-boot password? One typed boolean; the
     * password and its hash never leave the hub. Backs the `setup_wizard` admin step.
     *
     * See D728, D797.
     */
    getAdminBootstrapStatus: method(z.void(), z.object({ defaultPasswordInUse: z.boolean() }), {
      auth: 'admin',
    }),
    /** Create a user account. */
    createUser: method(CreateUserInputSchema, UserSummarySchema, {
      kind: 'mutation',
      auth: 'admin',
      access: 'create',
    }),
    /** Update a user's admin flag, allowed providers and devices, or scopes. */
    updateUser: method(UpdateUserInputSchema, z.object({ success: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
      access: 'create',
    }),
    /**
     * Disable or re-enable a user. Disabling ends every session of the user and the verifier
     * refuses the user from the next request. Refused for yourself and for the last break-glass admin.
     */
    setUserDisabled: method(
      z.object({ id: z.string(), disabled: z.boolean() }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin', access: 'create', caller: 'required' },
    ),
    /** Set the display-only email and name of a user (`null` clears one). */
    setUserProfile: method(
      z.object({
        id: z.string(),
        email: z.string().nullable().optional(),
        displayName: z.string().nullable().optional(),
      }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin', access: 'create' },
    ),
    /**
     * Change an account's username. Sessions, tokens and links are keyed by the user id and keep
     * working; the name is unique (same exact-match rule as sign-in).
     */
    renameUser: method(
      z.object({ id: z.string(), username: UsernameSchema }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin', access: 'create', caller: 'required' },
    ),
    /**
     * Move the break-glass role to another administrator: the target must be enabled, an admin and
     * hold a password. It ends with exactly ONE holder; the previous holder can then be demoted,
     * disabled or deleted under the usual last-admin rules. Any enabled administrator with a
     * password may call it, re-authenticated with their OWN current `password` (never logged).
     */
    transferBreakGlass: method(
      z.object({ toUserId: z.string(), password: z.string().min(1) }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin', access: 'create', caller: 'required' },
    ),
    /** Delete a user account. */
    deleteUser: method(z.object({ id: z.string() }), z.object({ success: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
      access: 'delete',
    }),
    /** Set a new password for a user. */
    resetPassword: method(
      z.object({ id: z.string(), newPassword: z.string().min(6) }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin', access: 'create' },
    ),
    /**
     * Replace what a person may do: `admin`, or a list of grant items (a
     * device, an app, "all devices"). An admin keeps no grants; a person with an
     * empty list reaches nothing but the baseline. A person who holds
     * `only-granted-features` keeps it: an access without the item is refused
     * unless `limitRemoved` says the limit is taken away on purpose.
     */
    setUserAccess: method(
      z.object({
        userId: z.string(),
        access: UserAccessSchema,
        limitRemoved: z.literal(true).optional(),
      }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin', access: 'create' },
    ),
    // Internal: the sign-in legs call it in process, behind the login limits and the lockout.
    /** Check a username and password; returns the user when valid, otherwise null. */
    validateCredentials: method(
      z.object({ username: z.string(), password: z.string() }),
      UserSummarySchema.nullable(),
      { kind: 'mutation', auth: 'admin', access: 'view', internal: true },
    ),

    // Scoped tokens are tokens (`auth.mintToken`, D892); the pre-D892
    // `createScopedToken` / `validateScopedToken` / `listScopedTokens` /
    // `revokeScopedToken` are gone with their format (D895).

    // ── TOTP / 2FA ─────────────────────────────────────────────────
    //
    // Setup → Confirm → (Verify on login) → Disable.
    //
    // A person enrolls their own factor through `auth.setupOwnTotp` /
    // `auth.confirmOwnTotp`, which need a login session and call these in
    // process. They are internal: `setupTotp` answers the secret, and on a
    // route it would hand an administrator (or a token) somebody else's.
    /** Start two-factor setup for a user and return the secret and QR data to enrol. */
    setupTotp: method(z.object({ userId: z.string() }), TotpSetupResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      access: 'create',
      internal: true,
    }),
    /** Confirm two-factor setup by checking the first code from the authenticator. */
    confirmTotp: method(
      z.object({ userId: z.string(), code: z.string() }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin', access: 'create', internal: true },
    ),
    /** Turn off two-factor authentication for a user. */
    disableTotp: method(z.object({ userId: z.string() }), z.object({ success: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
      access: 'delete',
    }),
    /** Whether two-factor authentication is enabled for a user. */
    getTotpStatus: method(z.object({ userId: z.string() }), TotpStatusSchema, {
      auth: 'admin',
    }),
    /**
     * Move every TOTP seed stored in plaintext into the keychain (owner `system`), leaving a marker
     * in the row. Dry run unless `apply`; idempotent; counts only.
     *
     * See D878.
     */
    migrateRawSecrets: method(RawSecretMigrationInputSchema, RawSecretMigrationReportSchema, {
      kind: 'mutation',
      auth: 'admin',
      access: 'create',
    }),
    // Internal: the second step of a login calls it in process, for the user its signed
    // challenge names and behind the lockout. On a route it is an unlimited code oracle.
    /** Check a two-factor code for a user. */
    verifyTotp: method(
      z.object({ userId: z.string(), code: z.string() }),
      z.object({ valid: z.boolean() }),
      { kind: 'mutation', auth: 'admin', access: 'view', internal: true },
    ),

    // ── OAuth account-linking grant ────────────────────────────────
    //
    // Core's /oauth2/* endpoints delegate here, in process: issue, exchange and
    // refresh are internal, because the consent screen and the client checks are
    // in those endpoints and not in these methods. Tokens are sso-bridge
    // JWTs (kinds oauth-code / oauth-access / oauth-refresh) and ALWAYS
    // carry isAdmin:false — the operator login proves hub control; the
    // issued token is minimal (device scope only).
    /** Issue a one-time OAuth authorization code that links a user to an integration instance. */
    oauthIssueCode: method(
      z.object({
        integrationId: z.string(),
        /** The integration instance the link is for. Omit for the default
         *  instance — never pass the addon id to mean it. */
        instanceId: z.string().optional(),
        userId: z.string(),
        username: z.string(),
        scopes: z.array(TokenScopeSchema),
        redirectUri: z.string(),
        hubUrl: z.string(),
        /** PKCE (RFC 7636) S256 challenge. Baked into the signed code; a code
         *  that carries one can ONLY be exchanged with the matching verifier. */
        codeChallenge: z.string().optional(),
        /** The integration's declared refresh lifetime — seconds, or `'never'`.
         *  From `OauthIntegrationDescriptor.refreshTokenTtlSec`. Baked into the
         *  code so the link carries its own lifetime; omit for the 30-day
         *  default. */
        refreshTtlSec: z.union([z.number().int().positive(), z.literal('never')]).optional(),
      }),
      z.object({ code: z.string() }),
      { kind: 'mutation', auth: 'admin', access: 'create', internal: true },
    ),
    /** Exchange an OAuth authorization code (with PKCE verifier when required) for access and refresh tokens. */
    oauthExchangeCode: method(
      z.object({
        code: z.string(),
        redirectUri: z.string(),
        /** PKCE verifier. REQUIRED when the code carries a challenge. */
        codeVerifier: z.string().optional(),
      }),
      z
        .object({
          accessToken: z.string(),
          refreshToken: z.string(),
          expiresIn: z.number(),
        })
        .nullable(),
      { kind: 'mutation', auth: 'admin', access: 'view', internal: true },
    ),
    /** Exchange a refresh token for a new access and refresh token pair; null when invalid. */
    oauthRefresh: method(
      z.object({ refreshToken: z.string() }),
      z
        .object({
          accessToken: z.string(),
          refreshToken: z.string(),
          expiresIn: z.number(),
        })
        .nullable(),
      { kind: 'mutation', auth: 'admin', access: 'view', internal: true },
    ),
    // On the router because the addons that authenticate their own link traffic
    // call it through `ctx.api`, which carries no session and passes no gate.
    /** Validate an OAuth access token and return its user, scopes and linked instance; null when invalid. */
    oauthVerifyAccessToken: method(
      z.object({ token: z.string() }),
      z
        .object({
          userId: z.string(),
          username: z.string(),
          scopes: z.array(TokenScopeSchema),
          /** The instance the link was made for, read from the SESSION.
           *  Absent = the default instance. `oauthLinkServesInstance` is the
           *  helper a per-instance route calls to compare it with the instance
           *  of its path; no route declares `perInstance` yet (the Alexa
           *  per-instance route, T3, is the first consumer). */
          instanceId: z.string().optional(),
        })
        .nullable(),
      { auth: 'admin', access: 'view' },
    ),

    // ── OAuth linked-session management (Phase D) ──────────────────
    //
    // The admin UI lists active account-linking sessions and revokes
    // them; revocation makes the linked integration's tokens fail
    // verification immediately.
    // ── External sign-in identities (D782) ─────────────────────────
    //
    // Self-service linking runs through the hub's `auth.*` procedures,
    // which bind the link to the signed-in session; these are the store
    // surface (admin on the wire, called in-process by the hub).
    /** List the external identities (SSO accounts) linked to a user. */
    listExternalIdentities: method(
      z.object({ userId: z.string() }),
      z.array(ExternalIdentitySchema),
      { auth: 'admin' },
    ),
    /** The user an identity is linked to, or `null`. */
    findUserByExternalIdentity: method(
      ExternalIdentityKeySchema,
      z.object({ userId: z.string(), issuer: z.string() }).nullable(),
      { auth: 'admin' },
    ),
    // Creating a link is NOT on the cap: it is hub-internal
    // (`UserManagementInternal.linkExternalIdentity` in @dominevo/server/system),
    // reached only by the SSO finish in the hub process. No wire — tRPC,
    // mesh or `ctx.api` — can plant a link.
    /** Remove one link of `userId`. `success: false` when it was not linked to that user. */
    unlinkExternalIdentity: method(
      ExternalIdentityKeySchema.extend({ userId: z.string() }),
      z.object({ success: z.boolean() }),
      { kind: 'mutation', auth: 'admin', access: 'delete' },
    ),

    /** List the active OAuth sessions of all users. */
    listOauthSessions: method(z.void(), z.array(OauthSessionSummarySchema), {
      auth: 'admin',
    }),
    /** Revoke one OAuth session so its tokens stop working. */
    revokeOauthSession: method(z.object({ id: z.string() }), z.object({ success: z.boolean() }), {
      kind: 'mutation',
      auth: 'admin',
      access: 'delete',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition

export type IUserManagementProvider = InferProvider<typeof userManagementCapability>

export {
  CreateUserInputSchema,
  ExternalIdentityKeySchema,
  ExternalIdentitySchema,
  OauthSessionSummarySchema,
  UpdateUserInputSchema,
  UserSummarySchema,
}
