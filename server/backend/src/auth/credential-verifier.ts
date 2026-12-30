/**
 * The ONE credential verifier (D892).
 *
 * Every bearer the hub accepts — on tRPC, on `/addon/:addonId/*`, on the
 * upload and whoami routes — is turned into a {@link Principal} here, and its
 * permissions are a `CredentialScope[]`. Nothing downstream asks which kind of
 * credential arrived: authorization reads `principal.scopes` through one
 * matcher (`authorize()` (`packages/system/src/auth/authorize.ts`)).
 *
 * What each credential carries:
 *
 *   | credential                  | scopes                                         |
 *   |-----------------------------|------------------------------------------------|
 *   | session JWT, admin          | `'*'`                                          |
 *   | session JWT, non-admin      | the viewer row alone (or nothing) + `addon-routes` |
 *   | `oauth-access` account link | the grant's scopes                             |
 *   | token (`auth.mintToken`)    | its row's `scopes`                             |
 *
 * There is no other format: a bearer that is not a hub JWT authenticates
 * nobody (D895 removed the pre-D892 opaque formats outright).
 */
import { createHash } from 'node:crypto'
import type {
  BearerPayloadShape,
  CredentialRefusalReason,
  CredentialScope,
  CredentialTokenClaims,
  LiveViewTokenClaims,
  UserScope,
} from '@dominevo/types'
import type { LiveViewGrants } from './live-view-grants.js'
import {
  ADMIN_SCOPE,
  classifyBearerPrincipal,
  normalizeTokenScopes,
  PREFERENCES_SELF_SCOPE,
} from '@dominevo/types'
import {
  getCredentialUsageRecorder,
  type CredentialUse,
  authorize,
  scopeSetSubject,
  type DeviceScopeLookup,
  type UserManagementInternal,
  userDirectoryEpoch,
} from '@dominevo/server/system'
import { readCredentialIdentity } from '../api/trpc/trpc-error-principal.js'
import { rowlessCredentialId } from './credential-key.js'
import { personSessionScopes } from './person-session-scopes.js'
import { intersectScopes } from './scope-escalation.js'

/**
 * Where the credential came from — for ATTRIBUTION (logs, the audit) only. No
 * gate reads it.
 */
export type PrincipalAuditTag = 'session' | 'integration' | 'token'

export interface Principal {
  /** The user the credential acts for. */
  readonly subjectId: string
  /** A display label (`alice`, `token:nightly backup`); never a secret. */
  readonly username: string
  /** Every permission the credential carries. */
  readonly scopes: readonly CredentialScope[]
  /** `scopes` holds `'*'`. */
  readonly isAdmin: boolean
  /** The id of the row that backs the credential: session, token, link. Revocation names it. */
  readonly credentialId: string
  readonly auditTag: PrincipalAuditTag
  /**
   * A person signed in through a login session (a session JWT). This is the
   * credential's PROVENANCE, not a permission: it is what lets a principal
   * re-authenticate, mint a token, or manage its own sessions — a token can
   * never mint a token (D816).
   */
  readonly interactive: boolean
  /**
   * The user holds this credential THEMSELVES — a login session, or an
   * account link they consented to — rather than a token minted from one.
   * Provenance again: such a principal may mint and manage its share links; a
   * minted token may not widen its own reach. It is NOT proof of a session: a
   * link never becomes one, so whatever yields a session, a code or a factor
   * asks `interactive` (D895).
   */
  readonly userDelegated: boolean
  /** The login session (`sid`) behind a session JWT. */
  readonly sessionId?: string
  /** When a session JWT expires, in epoch seconds (`exp`). A cookie minted from it must not outlive it. */
  readonly expiresAt?: number
  /** The OAuth session behind an account-link token. Diagnostics only. */
  readonly oauthSessionId?: string
  /** The `provider` claim of an account-link token, e.g. `oauth-access`. Diagnostics only. */
  readonly credential?: string
  /** The personal device a device credential is bound to (planning#1285); absent on every other principal. */
  readonly deviceBinding?: number
  /**
   * Only on a phone's device credential: what its OWNER holds now. The credential's live-view
   * reach is the owner's, read at authorize time (planning#1282, operator decision D3), so it
   * needs no stored grant and an existing credential has it without a re-pair.
   */
  readonly liveViewOwner?: LiveViewOwner
  /**
   * Only on a stateless LIVE-VIEW token (planning#1439): the id of that view. The hub scopes the
   * ladder's session calls to the media sessions this view opened; no row backs it.
   */
  readonly liveViewTokenId?: string
  /** When that token expires, in epoch seconds: a connection it opened ends then. */
  readonly liveViewExpiresAt?: number
  /** The grant that token is tied to (D1336): it stops with the grant. */
  readonly liveViewGrantRef?: string
}

/**
 * Whom a count of tries or tickets is kept for: a person over all their credentials, and once more over
 * all their live views from notifications, so neither of the two uses up what the other needs.
 */
export const personKeyOf = (principal: Principal): string =>
  `${principal.liveViewTokenId === undefined ? 'app' : 'live-view'}|${principal.subjectId}`

/** What a device credential's owner holds right now: an admin, or the scopes the user row has. */
export interface LiveViewOwner {
  readonly isAdmin: boolean
  readonly scopes: readonly UserScope[]
}

/** What the audit of an admin-capable token's use records about the request. */
export interface RequestFacts {
  readonly path?: string
  readonly ip?: string
  /** A bounded client label (the User-Agent). */
  readonly client?: string
}

/** The one call the verifier makes of the usage recorder. */
export interface VerifierUsageRecorder {
  record(use: CredentialUse): void
}

export interface VerifierLogger {
  warn(message: string, options?: { meta?: Record<string, unknown> }): void
}

/** Why a bearer verified to nobody, as the hub logs it (never the token). */
export type BearerRefusalReason =
  | 'expired'
  | 'bad-signature'
  | 'malformed'
  | 'session-ended'
  | 'token-not-live'
  | 'unverifiable'

/** Tokens already reported, by digest: one line per token, bounded. */
const REPORTED_REFUSALS_MAX = 2048
const reportedRefusals = new Set<string>()

function refusalReasonOf(error: unknown): BearerRefusalReason {
  if (!(error instanceof Error)) return 'unverifiable'
  if (error.name === 'TokenExpiredError') return 'expired'
  if (error.name === 'SessionRevokedError') return 'session-ended'
  if (error.name === 'JsonWebTokenError') {
    return error.message.includes('malformed') ? 'malformed' : 'bad-signature'
  }
  return 'unverifiable'
}

/** The user-management surface the verifier reads: who exists, who is admin, live scopes. */
export interface VerifierUserDirectory {
  listUsers?(): Promise<
    readonly {
      id: string
      isAdmin: boolean
      /** A disabled user is refused by every door of the verifier. */
      disabled?: boolean
      scopes?: readonly UserScope[]
    }[]
  >
}

/** A live unified-token row, as the verifier needs it. */
export interface VerifiedTokenRow {
  readonly id: string
  readonly subjectId: string
  readonly label: string
  readonly scopes: readonly CredentialScope[]
  /** The personal device the token is bound to, when it is a device credential. */
  readonly deviceBinding?: number
}

/** The unified-token store: the row behind a `jti`, or `null` (unknown, revoked, expired). */
export interface VerifierTokenRows {
  lookupLive(jti: string): Promise<VerifiedTokenRow | null>
  /** Why a known token is not live (`rotated`, `revoked`, `expired`); `null` for an unknown or live one. */
  refusalOf?(jti: string): Promise<CredentialRefusalReason | null>
}

/**
 * The claims of a verified hub JWT, as signed — every field unknown until read
 * (a session, an account link, a unified token, or something to refuse).
 */
export interface VerifiedJwtClaims extends BearerPayloadShape {
  readonly username?: unknown
  readonly sid?: unknown
  readonly exp?: unknown
}

/** The verifier's `isAdmin` derivation: the scope set holds `'*'`, asked of `authorize`. */
function holdsAdmin(scopes: readonly CredentialScope[]): boolean {
  return authorize(scopeSetSubject(scopes), { kind: 'admin-scope' }).ok
}

function stringClaim(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export interface CredentialVerifierDeps {
  /**
   * Verify a hub session-family JWT (signature, expiry, the login session
   * behind a session JWT). Throws when invalid — and for a minted token, which
   * carries its own audience and is refused by every raw verify (D895).
   */
  readonly verifyJwt: (token: string) => VerifiedJwtClaims
  /** Verify a minted token (`auth.mintToken`): signature + its audience. Throws when invalid. */
  readonly verifyCredentialJwt: (token: string) => CredentialTokenClaims
  /**
   * Verify a stateless live-view token (planning#1439): signature, audience AND expiry. Throws
   * when invalid. Absent = a door that does not serve live views refuses them.
   */
  readonly verifyLiveViewJwt?: (token: string) => LiveViewTokenClaims
  /** The live grants (D1336). Without it a token that carries a ref is refused. */
  readonly liveViewGrants?: Pick<LiveViewGrants, 'holds'>
  readonly users: () => VerifierUserDirectory | null
  readonly internal: () => UserManagementInternal | null
  readonly tokenRows: () => VerifierTokenRows | null
  readonly logger?: VerifierLogger | null
  readonly now?: () => number
  /** The live-scope memo; shared across verifiers so it outlives a request. */
  readonly scopeMemo?: ScopeMemo
  /** The user-list memo; shared across verifiers so it outlives a request. */
  readonly usersMemo?: UsersMemo
  /** Ancestor / type / location lookups for device selectors (tRPC passes it). */
  readonly deviceScopeLookup?: DeviceScopeLookup
  /** Where every verified request is noted (default: the process-wide recorder). */
  readonly usage?: VerifierUsageRecorder
}

export interface CredentialVerifier {
  /** The principal behind `bearer`, or `null` when it authenticates nobody. Never throws. */
  verify(bearer: string | null | undefined, facts?: RequestFacts): Promise<Principal | null>
  /**
   * Why a bearer that verified to nobody WAS a minted token that is no longer live, for the
   * client to act on without a retry loop. `null` when it is not a minted token, is unknown,
   * or is live. Never throws.
   */
  refusalOf(bearer: string | null | undefined): Promise<CredentialRefusalReason | null>
}

// ── Live scopes for a non-admin session ────────────────────────────────

/**
 * The JWT embeds scopes at login, so an admin's scope edit reached a live
 * session only at the next login (2026-08-15). The store is re-read per user,
 * memoized: a change propagates within the TTL and a busy session costs one
 * store read per window. The JWT's copy is the fallback when the store is
 * unreachable, so a hiccup never locks anybody out mid-request.
 */
const SCOPE_REFRESH_TTL_MS = 30_000
const SCOPE_REFRESH_MISS_TTL_MS = 5_000
const SCOPE_MEMO_MAX = 512

export interface ScopeMemoEntry {
  readonly at: number
  /** The user-directory epoch this entry was read at: a write since then drops it. */
  readonly epoch: number
  readonly scopes: readonly UserScope[] | null
}

/** userId -> the scopes last read from the store (or `null`: unreadable). */
export type ScopeMemo = Map<string, ScopeMemoEntry>

/**
 * The user list, read at most once per {@link USERS_MEMO_TTL_MS}: every token
 * and account-link verify asks whether its subject still exists and is still
 * an admin, and that must not cost a full store read per request. A deletion
 * or a demotion therefore applies within the window.
 */
const USERS_MEMO_TTL_MS = 5_000

type DirectoryUser = {
  id: string
  username?: string
  isAdmin: boolean
  disabled?: boolean
  scopes?: readonly UserScope[]
}

export interface UsersMemo {
  entry: {
    readonly at: number
    /** The user-directory epoch the list was read at: a write since then drops it. */
    readonly epoch: number
    /** The directory the list came from: another directory never reuses it. */
    readonly source: VerifierUserDirectory
    readonly users: readonly DirectoryUser[]
  } | null
}

/** Is `userId` still a user, and still an admin? `null` when it cannot be read. */
interface SubjectFacts {
  readonly exists: boolean
  /** The CURRENT name (a rename leaves the signed claim stale); absent when the directory omits it. */
  readonly username?: string
  readonly isAdmin: boolean
  /** Present and disabled: refused like an absent subject. */
  readonly disabled: boolean
}

export function createCredentialVerifier(deps: CredentialVerifierDeps): CredentialVerifier {
  const now = deps.now ?? Date.now
  const scopeMemo: ScopeMemo = deps.scopeMemo ?? new Map()
  const usersMemo: UsersMemo = deps.usersMemo ?? { entry: null }

  const listUsersOnce = async (): Promise<readonly DirectoryUser[] | null> => {
    const at = now()
    const epoch = userDirectoryEpoch()
    const users = deps.users()
    if (users === null || typeof users.listUsers !== 'function') return null
    const cached = usersMemo.entry
    if (
      cached !== null &&
      cached.source === users &&
      cached.epoch === epoch &&
      at - cached.at < USERS_MEMO_TTL_MS
    ) {
      return cached.users
    }
    try {
      const fresh = await users.listUsers()
      usersMemo.entry = { at, epoch, source: users, users: fresh }
      return fresh
    } catch {
      return null
    }
  }

  const liveScopes = async (userId: string): Promise<readonly UserScope[] | null> => {
    const at = now()
    const epoch = userDirectoryEpoch()
    const cached = scopeMemo.get(userId)
    if (
      cached !== undefined &&
      cached.epoch === epoch &&
      at - cached.at < (cached.scopes === null ? SCOPE_REFRESH_MISS_TTL_MS : SCOPE_REFRESH_TTL_MS)
    ) {
      return cached.scopes
    }
    const fresh = (await listUsersOnce())?.find((u) => u.id === userId)
    const scopes = fresh === undefined ? null : readableScopes(fresh.scopes ?? [], userId)
    scopeMemo.set(userId, { at, epoch, scopes })
    if (scopeMemo.size > SCOPE_MEMO_MAX) {
      for (const [key, entry] of scopeMemo) {
        if (at - entry.at > SCOPE_REFRESH_TTL_MS * 4) scopeMemo.delete(key)
      }
    }
    return scopes
  }

  const subjectFacts = async (userId: string): Promise<SubjectFacts | null> => {
    const all = await listUsersOnce()
    if (all === null) return null
    const user = all.find((u) => u.id === userId)
    return user === undefined
      ? { exists: false, isAdmin: false, disabled: false }
      : {
          exists: true,
          ...(user.username !== undefined ? { username: user.username } : {}),
          isAdmin: user.isAdmin,
          disabled: user.disabled === true,
        }
  }

  const usage = deps.usage ?? getCredentialUsageRecorder()

  const warnedDroppedScopes = new Set<string>()
  /** The ONE place stored or claimed scope rows are cut to the rows this build knows (the live user row, a link's claims, the JWT fallback); a dropped row (the retired viewer row) is said once per subject, never silently. */
  const readableScopes = (raw: unknown, userId: string): UserScope[] => {
    const scopes = normalizeTokenScopes(raw)
    const claimed = Array.isArray(raw) ? raw.length : 0
    if (claimed > scopes.length && !warnedDroppedScopes.has(userId)) {
      warnedDroppedScopes.add(userId)
      deps.logger?.warn(
        'auth: an account link carries a scope row this build dropped (a legacy viewer row)',
        {
          meta: { subjectId: userId, dropped: claimed - scopes.length },
        },
      )
    }
    return scopes
  }

  /** One warn per distinct token saying why it authenticates nobody; the token itself is never logged. */
  const reportRefusal = (token: string, reason: BearerRefusalReason, facts: RequestFacts): void => {
    if (deps.logger === null || deps.logger === undefined) return
    const digest = createHash('sha256').update(token).digest('hex').slice(0, 16)
    if (reportedRefusals.has(digest)) return
    if (reportedRefusals.size >= REPORTED_REFUSALS_MAX) reportedRefusals.clear()
    reportedRefusals.add(digest)
    deps.logger.warn('auth: bearer token rejected, the call proceeds as anonymous', {
      meta: {
        reason,
        tokenDigest: digest,
        ...(facts.ip !== undefined ? { ip: facts.ip } : {}),
        ...(facts.client !== undefined ? { client: facts.client } : {}),
        ...(facts.path !== undefined ? { path: facts.path } : {}),
      },
    })
  }

  /** Note one verified request of a credential: its last use, address, client. */
  const noteUse = (
    kind: CredentialUse['kind'],
    credentialId: string,
    userId: string,
    facts: RequestFacts,
  ): void => {
    usage.record({
      kind,
      credentialId,
      userId,
      ...(facts.ip !== undefined ? { ip: facts.ip } : {}),
      ...(facts.client !== undefined ? { client: facts.client } : {}),
    })
  }

  // ── The unified token ────────────────────────────────────────────────

  /** `row`'s scopes cut down to what its (non-admin) subject holds now; `null` when unreadable. */
  const narrowedToSubject = async (
    row: Pick<VerifiedTokenRow, 'subjectId' | 'scopes'>,
  ): Promise<readonly CredentialScope[] | null> => {
    const live = await liveScopes(row.subjectId)
    if (live === null) return null
    return intersectScopes(row.scopes, live, deps.deviceScopeLookup)
  }

  /** A phone's device credential carries its owner's live reach; nothing else does. */
  const liveViewOwnerOf = async (
    row: VerifiedTokenRow,
    isAdmin: boolean,
  ): Promise<LiveViewOwner | null> => {
    if (row.deviceBinding === undefined) return null
    if (!row.scopes.some((s) => s !== ADMIN_SCOPE && s.type === 'device-extension')) return null
    if (isAdmin) return { isAdmin: true, scopes: [] }
    const live = await liveScopes(row.subjectId)
    return live === null ? null : { isAdmin: false, scopes: live }
  }

  const unifiedToken = async (
    claims: CredentialTokenClaims,
    facts: RequestFacts,
  ): Promise<Principal | null> => {
    const rows = deps.tokenRows()
    if (rows === null) return null
    // Revocation and expiry live on the row, looked up by `jti` every time.
    const row = await rows.lookupLive(claims.jti).catch(() => null)
    if (row === null || row.subjectId !== claims.sub) return null
    // The subject must still exist; an admin token dies with its subject's admin bit.
    const subject = await subjectFacts(row.subjectId)
    if (subject === null || !subject.exists || subject.disabled) return null
    if (holdsAdmin(row.scopes) && !subject.isAdmin) return null
    // The ROW's scopes, never the claim's: the row is what the operator listed.
    // A non-admin's token never outgrows its subject: an admin who narrows the
    // user narrows every token the user minted, at the next verify.
    const scopes = subject.isAdmin ? row.scopes : await narrowedToSubject(row)
    if (scopes === null || scopes.length === 0) return null
    const liveViewOwner = await liveViewOwnerOf(row, subject.isAdmin)
    const principal: Principal = {
      subjectId: row.subjectId,
      username: `token:${row.label}`,
      scopes,
      isAdmin: holdsAdmin(scopes),
      credentialId: row.id,
      auditTag: 'token',
      interactive: false,
      userDelegated: false,
      ...(row.deviceBinding !== undefined ? { deviceBinding: row.deviceBinding } : {}),
      ...(liveViewOwner !== null ? { liveViewOwner } : {}),
    }
    noteUse('credential-token', row.id, row.subjectId, facts)
    return principal
  }

  /**
   * A stateless live-view token (planning#1439): its claims are the whole authority, so only
   * the SUBJECT is read — it must still exist and be enabled, and a non-admin's reach is cut to
   * what the user holds now (a camera the user lost stops serving within the memo window).
   */
  const liveViewToken = async (claims: LiveViewTokenClaims): Promise<Principal | null> => {
    const { grantRef } = claims
    if (grantRef !== undefined && deps.liveViewGrants?.holds(grantRef) !== true) return null
    const subject = await subjectFacts(claims.sub)
    if (subject === null || !subject.exists || subject.disabled) return null
    const granted: readonly CredentialScope[] = [
      {
        type: 'share-view',
        grant: {
          kind: 'grid-view',
          deviceIds: [claims.deviceId],
          adaptive: true,
          ...(claims.talk ? { talk: true } : {}),
        },
      },
    ]
    const scopes = subject.isAdmin
      ? granted
      : await narrowedToSubject({ subjectId: claims.sub, scopes: granted })
    if (scopes === null || scopes.length === 0) return null
    return {
      subjectId: claims.sub,
      username: `live-view:${claims.deviceId}`,
      scopes,
      isAdmin: false,
      credentialId: `live-view:${claims.jti}`,
      auditTag: 'token',
      interactive: false,
      userDelegated: false,
      liveViewTokenId: claims.jti,
      liveViewExpiresAt: claims.exp,
      ...(grantRef === undefined ? {} : { liveViewGrantRef: grantRef }),
    }
  }

  // ── Session and account-link JWTs ────────────────────────────────────

  /** A minted token's claims, or `null` when `token` is not one (D895: its own audience). */
  const credentialClaims = (
    token: string,
  ): { readonly claims: CredentialTokenClaims } | { readonly error: unknown } => {
    try {
      return { claims: deps.verifyCredentialJwt(token) }
    } catch (error) {
      return { error }
    }
  }

  const hubJwt = async (token: string, facts: RequestFacts): Promise<Principal | null> => {
    let payload: VerifiedJwtClaims
    try {
      payload = deps.verifyJwt(token)
    } catch (err) {
      // Not a session-family JWT. A minted token is refused by `verifyJwt` by
      // construction (its audience), and verifies only through its own door.
      const credential = credentialClaims(token)
      if ('error' in credential && deps.verifyLiveViewJwt !== undefined) {
        try {
          const principal = await liveViewToken(deps.verifyLiveViewJwt(token))
          if (principal === null) reportRefusal(token, 'token-not-live', facts)
          return principal
        } catch (liveError) {
          // A live-view token that EXPIRED is told as such; any other miss is the credential
          // verifier's own verdict (the audience refusal is not an answer about this token).
          if (refusalReasonOf(liveError) === 'expired') {
            reportRefusal(token, 'expired', facts)
            return null
          }
        }
      }
      if ('error' in credential) {
        // A session that ended is named as such; anything else is the minted-token
        // verifier's own verdict (expired, bad signature), not the audience refusal
        // `verifyJwt` gives every minted token.
        const reason =
          err instanceof Error && err.name === 'SessionRevokedError'
            ? 'session-ended'
            : refusalReasonOf(credential.error)
        reportRefusal(token, reason, facts)
        return null
      }
      const principal = await unifiedToken(credential.claims, facts)
      if (principal === null) reportRefusal(token, 'token-not-live', facts)
      return principal
    }
    // A pre-v2 JWT (no `isAdmin`) would degrade into "non-admin, no scopes";
    // refuse it so the client signs in again.
    if (typeof payload.isAdmin !== 'boolean') return null
    // Every token this hub mints verifies under one key, so a valid signature
    // means "we minted this", never "this is an API credential" (D103). Only a
    // session and an `oauth-access` link are credentials; a code, a refresh
    // token, a bridge, a TOTP challenge are refused.
    const classified = classifyBearerPrincipal(payload)
    if (classified.kind === 'not-a-credential') {
      deps.logger?.warn('auth: refused a bearer that is not an API credential', {
        meta: {
          reason: classified.reason,
          userId: stringClaim(payload.userId) ?? 'unknown',
        },
      })
      return null
    }
    const userId = stringClaim(payload.userId) ?? 'unknown'
    const username = stringClaim(payload.username) ?? 'unknown'
    if (classified.kind === 'integration') {
      // An account link is governed by the grant the operator consented to,
      // never by the linking user's record (2026-08-19), and never admin. Its
      // subject must still be a user: a link minted for nobody (an empty
      // `userId`) or for a deleted account authenticates nobody.
      const subject = userId === 'unknown' || userId === '' ? null : await subjectFacts(userId)
      if (subject === null || !subject.exists || subject.disabled) return null
      const identity = readCredentialIdentity(payload)
      if (identity.sessionId !== undefined)
        noteUse('oauth-session', identity.sessionId, userId, facts)
      return {
        subjectId: userId,
        username,
        scopes: readableScopes(payload.scopes ?? [], userId),
        isAdmin: false,
        credentialId: identity.sessionId ?? rowlessCredentialId('oauth', userId),
        auditTag: 'integration',
        interactive: false,
        userDelegated: true,
        ...(identity.sessionId !== undefined ? { oauthSessionId: identity.sessionId } : {}),
        ...(identity.credential !== undefined ? { credential: identity.credential } : {}),
      }
    }
    const sessionId = stringClaim(payload.sid)
    const expiresAt = typeof payload.exp === 'number' ? payload.exp : undefined
    const subject = await subjectFacts(userId)
    const base = {
      subjectId: userId,
      // The session is keyed by the user id; the claim's name is only a snapshot from sign-in.
      username:
        subject?.exists === true && subject.username !== undefined ? subject.username : username,
      credentialId: sessionId ?? rowlessCredentialId('session', userId),
      auditTag: 'session' as const,
      interactive: true,
      userDelegated: true,
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    }
    if (sessionId !== undefined) noteUse('login-session', sessionId, userId, facts)
    // A non-admin person's session reaches NO addon route (planning#857): only
    // an admin's `'*'` does, until assignable apps bring a per-user grant.
    // A person's session always reaches its OWN account preferences (D894);
    // `'*'` does not imply that grant, so the admin session names it too.
    // The `isAdmin` claim is a snapshot from login: an admin demoted since then
    // is re-read from the user directory and carries the viewer scopes below.
    // A subject the directory no longer lists is demoted too (`exists: false`).
    // Only an UNREADABLE directory (null) keeps the claim, on purpose: the JWT is
    // signed, unexpired and its login session is live, and failing closed would
    // lock every admin out of the UI needed to repair the directory.
    // A disabled person is refused whatever the JWT claims: the directory is read per request
    // (memoized only until the next directory write), the JWT is a snapshot from login.
    if (subject !== null && subject.exists && subject.disabled) return null
    const stillAdmin = payload.isAdmin ? subject?.isAdmin !== false : false
    if (stillAdmin) {
      return {
        ...base,
        scopes: [ADMIN_SCOPE, PREFERENCES_SELF_SCOPE],
        isAdmin: true,
      }
    }
    const fresh = await liveScopes(userId)
    const capability = fresh ?? readableScopes(payload.scopes ?? [], userId)
    return {
      ...base,
      // The stored rows may still be a pre-viewer grant set. A person is
      // decided by the viewer row alone; the rest is not a role.
      scopes: personSessionScopes([...capability, PREFERENCES_SELF_SCOPE]),
      isAdmin: false,
    }
  }

  return {
    async refusalOf(bearer) {
      if (bearer === null || bearer === undefined || bearer === '') return null
      const credential = credentialClaims(bearer)
      if ('error' in credential) return null
      try {
        const rows = deps.tokenRows()
        return rows?.refusalOf === undefined ? null : await rows.refusalOf(credential.claims.jti)
      } catch {
        return null
      }
    },
    async verify(bearer, facts = {}) {
      if (bearer === null || bearer === undefined || bearer === '') return null
      try {
        return await hubJwt(bearer, facts)
      } catch {
        return null
      }
    },
  }
}
