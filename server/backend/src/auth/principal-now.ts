/**
 * A verified principal, judged again later (planning#1368): what the person or token behind an open
 * connection holds NOW. The verifier decides a bearer once; a socket outlives that decision, and a
 * socket opened with a ticket has no bearer to verify again. So the question is asked of the rows the
 * verifier reads: the user, the login session, the token.
 *
 * A row that could not be read is `unreadable`, which is no answer about anybody: the caller changes
 * nothing on it.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { ADMIN_SCOPE, type HubConnectionEnd, type UserScope } from '@dominevo/types'
import type { LiveViewOwner, Principal, VerifierTokenRows } from './credential-verifier.js'
import type { LiveViewGrants } from './live-view-grants.js'
import { personSessionScopes } from './person-session-scopes.js'
import { intersectScopes } from './scope-escalation.js'

export interface DirectoryPerson {
  readonly id: string
  readonly username: string
  readonly isAdmin: boolean
  readonly disabled?: boolean
  readonly scopes: readonly UserScope[]
}

export type PrincipalNow =
  | { readonly kind: 'holds'; readonly principal: Principal }
  | {
      readonly kind: 'gone'
      readonly reason: Extract<HubConnectionEnd, 'signed-out' | 'credential-expired'>
    }
  | { readonly kind: 'unreadable' }

export type PrincipalJudge = (principal: Principal) => Promise<PrincipalNow>

export interface PrincipalNowDeps {
  readonly users: () => { listUsers(): Promise<readonly DirectoryPerson[]> } | null | undefined
  readonly tokenRows: () => VerifierTokenRows | null
  /** Why a login session is refused now (`createSessionTokenCheck`), `null` when it is live. */
  readonly sessionRefusal: (principal: Principal, sessionId: string) => string | null
  readonly lookup: DeviceScopeLookup
  /** The live grants (D1336). Without it a principal tied to a grant is gone. */
  readonly liveViewGrants?: Pick<LiveViewGrants, 'holds'>
  readonly now?: () => number
}

const SIGNED_OUT: PrincipalNow = { kind: 'gone', reason: 'signed-out' }
const EXPIRED: PrincipalNow = { kind: 'gone', reason: 'credential-expired' }
const UNREADABLE: PrincipalNow = { kind: 'unreadable' }

/** A link of another service to an account: neither a person's session nor a token. */
export const isAccountLink = (principal: Principal): boolean =>
  principal.auditTag !== 'token' && !principal.interactive

function sessionNow(refusal: string | null): PrincipalNow | null {
  if (refusal === null) return null
  if (refusal === 'session-store-unavailable') return UNREADABLE
  return refusal === 'session-expired' ? EXPIRED : SIGNED_OUT
}

/** One reading of the user directory, asked about any number of principals; `null` = unreadable. */
export function createPrincipalNow(deps: PrincipalNowDeps): () => Promise<PrincipalJudge | null> {
  const now = deps.now ?? Date.now
  const tokenNow = async (principal: Principal, user: DirectoryPerson): Promise<PrincipalNow> => {
    const rows = deps.tokenRows()
    if (rows === null) return UNREADABLE
    const row = await rows.lookupLive(principal.credentialId)
    if (row === null) {
      const why = await rows.refusalOf?.(principal.credentialId)
      return why === 'expired' ? EXPIRED : SIGNED_OUT
    }
    const isAdmin = row.scopes.includes(ADMIN_SCOPE)
    if (isAdmin && !user.isAdmin) return SIGNED_OUT
    const owner: LiveViewOwner = {
      isAdmin: user.isAdmin,
      scopes: user.isAdmin ? [] : user.scopes,
    }
    return {
      kind: 'holds',
      principal: {
        ...principal,
        scopes: user.isAdmin ? row.scopes : intersectScopes(row.scopes, user.scopes, deps.lookup),
        isAdmin,
        ...(principal.liveViewOwner !== undefined ? { liveViewOwner: owner } : {}),
      },
    }
  }

  /** No row stands behind a live-view token: its clock and its person decide, as when it is verified. */
  const liveViewNow = (principal: Principal, user: DirectoryPerson): PrincipalNow => {
    const { liveViewExpiresAt, liveViewGrantRef, scopes } = principal
    if (liveViewExpiresAt === undefined || liveViewExpiresAt * 1000 <= now()) return EXPIRED
    if (liveViewGrantRef !== undefined && deps.liveViewGrants?.holds(liveViewGrantRef) !== true) {
      return EXPIRED
    }
    if (user.isAdmin) return { kind: 'holds', principal }
    return {
      kind: 'holds',
      principal: { ...principal, scopes: intersectScopes(scopes, user.scopes, deps.lookup) },
    }
  }

  const judge = async (
    principal: Principal,
    users: readonly DirectoryPerson[],
  ): Promise<PrincipalNow> => {
    const user = users.find((u) => u.id === principal.subjectId)
    if (user === undefined || user.disabled === true) return SIGNED_OUT
    if (principal.liveViewTokenId !== undefined) return liveViewNow(principal, user)
    if (principal.auditTag === 'token') return tokenNow(principal, user)
    // An account link is not judged here, so it never holds.
    if (isAccountLink(principal)) return SIGNED_OUT
    const ended =
      principal.sessionId === undefined
        ? null
        : sessionNow(deps.sessionRefusal(principal, principal.sessionId))
    if (ended !== null) return ended
    return {
      kind: 'holds',
      principal: {
        ...principal,
        isAdmin: user.isAdmin,
        scopes: user.isAdmin ? [ADMIN_SCOPE] : personSessionScopes(user.scopes),
      },
    }
  }

  return async () => {
    const directory = deps.users()
    if (directory === null || directory === undefined) return null
    const users = await directory.listUsers().catch(() => null)
    if (users === null) return null
    return (principal) => judge(principal, users).catch(() => UNREADABLE)
  }
}
