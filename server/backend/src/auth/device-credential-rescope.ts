/**
 * The boot pass that brings STORED device credentials to today's grants (planning#1544, D1240).
 *
 * A phone or a watch keeps its token for weeks, and the token's reach is the row's `scopes`, not a
 * claim in the token. A row minted while a grant was missing (or before one joined the list) would
 * therefore stay short until its half life. This pass rewrites the scopes of every live device
 * credential to exactly what `deviceCredentialScopes(owner, surface)` would mint now, wider or
 * narrower; the token, its expiry, its owner and its device are untouched.
 *
 * It decides nothing on a read that failed: no users, no rows or no feature policy means nothing
 * is written, and the pass runs again at the next addon event. The verifier reads the row on every
 * request and re-cuts it to the owner, so a rewrite applies at once and never outgrows the owner.
 */
import type { IScopedLogger, UserScope } from '@dominevo/types'
import { METHOD_ACCESS_MAP, normalizeTokenScopes } from '@dominevo/types'
import { getFeaturePolicy } from '@dominevo/server/system'
import type {
  CredentialTokenRecord,
  CredentialTokenService,
} from '../core/auth/credential-token.service.js'
import {
  DEVICE_TOKEN_CREATOR,
  deviceCredentialGrants,
  deviceCredentialScopes,
  sameScopes,
  surfaceOfLabel,
  type DeviceOwnerFacts,
} from './device-credential.js'

/** A user as the pass reads it from the directory. */
export interface RescopeUser {
  readonly id: string
  readonly isAdmin: boolean
  readonly disabled?: boolean
  readonly scopes?: readonly UserScope[]
}

export interface DeviceCredentialRescopeDeps {
  readonly tokens: Pick<CredentialTokenService, 'list' | 'rescopeDeviceToken' | 'isBound'>
  /** Every user; `null` or a throw means the directory could not be read. */
  readonly users: () => Promise<readonly RescopeUser[] | null>
  /** The features of which it can be told NOW whether a person holds them; read once per pass. */
  readonly features: () => Promise<ReadonlySet<string>>
  readonly logger: IScopedLogger
  readonly now?: () => number
}

export interface DeviceCredentialRescopeOutcome {
  /** `false` = something could not be read; run the pass again later. */
  readonly complete: boolean
  readonly rewritten: number
  readonly unchanged: number
  /** Live rows whose owner is gone, disabled or unreadable, or whose surface is unknown. */
  readonly skipped: number
  /** Live rows left alone because a feature their grants need cannot be decided yet. */
  readonly deferred: number
  readonly failed: number
}

const NOTHING_READ: DeviceCredentialRescopeOutcome = {
  complete: false,
  rewritten: 0,
  unchanged: 0,
  skipped: 0,
  deferred: 0,
  failed: 0,
}

type RowOutcome = 'rewritten' | 'unchanged' | 'skipped' | 'deferred' | 'failed'

/** Why a row was not checked, for the log. */
const LEFT_AS_IT_WAS: Readonly<Record<'skipped' | 'deferred', string>> = {
  skipped: 'its owner is missing, disabled or unreadable, or it is no longer live',
  deferred: 'a feature its grants depend on is not in the policy yet',
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A device credential that still authenticates: the pass touches nothing else. */
function isLiveDeviceCredential(row: CredentialTokenRecord, at: number): boolean {
  return (
    row.createdBy === DEVICE_TOKEN_CREATOR &&
    row.deviceBinding !== null &&
    row.revokedAt === null &&
    row.supersededBy === null &&
    row.expiresAt !== null &&
    row.expiresAt > at
  )
}

/** The owner as the mint reads it; `null` when a stored scope row cannot be read. */
function ownerFactsOf(user: RescopeUser): DeviceOwnerFacts | null {
  const stored = user.scopes ?? []
  const scopes = normalizeTokenScopes(stored)
  if (!user.isAdmin && scopes.length < stored.length) return null
  return { isAdmin: user.isAdmin, scopes }
}

/** The features the grants of a surface depend on. */
function featuresOfGrants(surface: Parameters<typeof deviceCredentialGrants>[0]): string[] {
  const targets = new Set(
    deviceCredentialGrants(surface).flatMap((g) => (g.type === 'capability' ? [g.target] : [])),
  )
  return [
    ...new Set(
      Object.values(METHOD_ACCESS_MAP).flatMap((m) =>
        targets.has(m.capName) && m.featureId !== null ? [m.featureId] : [],
      ),
    ),
  ]
}

/**
 * The features the live policy can decide. Before its catalog and overrides were both read, a
 * viewer feature reads as "not held", and a rewrite then would drop a grant the person holds.
 */
export async function decidableFeatures(): Promise<ReadonlySet<string>> {
  const policy = getFeaturePolicy()
  if (policy === null) return new Set()
  await policy.refresh()
  return new Set(policy.settled() ? policy.catalog().map((entry) => entry.id) : [])
}

async function rescopeRow(
  row: CredentialTokenRecord,
  owners: ReadonlyMap<string, RescopeUser>,
  features: ReadonlySet<string>,
  deps: DeviceCredentialRescopeDeps,
): Promise<RowOutcome> {
  if (row.deviceBinding === null) return 'skipped'
  const surface = surfaceOfLabel(row.label, row.deviceBinding)
  const user = owners.get(row.subjectId)
  if (surface === null || user === undefined || user.disabled === true) return 'skipped'
  const owner = ownerFactsOf(user)
  if (owner === null) return 'skipped'
  if (!owner.isAdmin && featuresOfGrants(surface).some((id) => !features.has(id))) {
    return 'deferred'
  }
  const scopes = deviceCredentialScopes(owner, surface)
  if (sameScopes(row.scopes, scopes)) return 'unchanged'
  return (await deps.tokens.rescopeDeviceToken(row.id, scopes)) ? 'rewritten' : 'skipped'
}

export async function rescopeDeviceCredentials(
  deps: DeviceCredentialRescopeDeps,
): Promise<DeviceCredentialRescopeOutcome> {
  if (!deps.tokens.isBound()) return NOTHING_READ
  let users: readonly RescopeUser[] | null
  let rows: readonly CredentialTokenRecord[]
  let features: ReadonlySet<string>
  try {
    features = await deps.features()
    users = await deps.users()
    rows = await deps.tokens.list()
  } catch (err) {
    deps.logger.warn('device credentials not re-scoped: a read failed, nothing was written', {
      meta: { error: errorText(err) },
    })
    return NOTHING_READ
  }
  if (users === null) {
    deps.logger.warn('device credentials not re-scoped: the users could not be read')
    return NOTHING_READ
  }
  const owners = new Map(users.map((user) => [user.id, user]))
  const at = (deps.now ?? Date.now)()
  const results: RowOutcome[] = []
  for (const row of rows.filter((r) => isLiveDeviceCredential(r, at))) {
    try {
      const result = await rescopeRow(row, owners, features, deps)
      results.push(result)
      if (result === 'skipped' || result === 'deferred') {
        deps.logger.debug(`device credential left as it was: ${LEFT_AS_IT_WAS[result]}`, {
          ...(row.deviceBinding === null ? {} : { tags: { deviceId: row.deviceBinding } }),
          meta: { tokenId: row.id },
        })
      }
    } catch (err) {
      results.push('failed')
      deps.logger.warn('device credential could not be re-scoped', {
        ...(row.deviceBinding === null ? {} : { tags: { deviceId: row.deviceBinding } }),
        meta: { tokenId: row.id, error: errorText(err) },
      })
    }
  }
  const count = (kind: RowOutcome): number => results.filter((r) => r === kind).length
  const outcome: DeviceCredentialRescopeOutcome = {
    complete: count('deferred') === 0 && count('failed') === 0,
    rewritten: count('rewritten'),
    unchanged: count('unchanged'),
    skipped: count('skipped'),
    deferred: count('deferred'),
    failed: count('failed'),
  }
  deps.logger.info('device credentials checked against the grants of today', {
    meta: { ...outcome },
  })
  return outcome
}

export interface DeviceCredentialRescopeArming {
  readonly pass: () => Promise<DeviceCredentialRescopeOutcome>
  /** Calls back when something the pass reads may have become readable; returns the unsubscribe. */
  readonly onRetry: (retry: () => void) => () => void
}

/**
 * Run the pass now and again at each retry signal until one completes. One pass at a time; a
 * signal during a pass runs it once more. Never rejects, so boot never waits on it or fails by it.
 */
export function armDeviceCredentialRescope(arming: DeviceCredentialRescopeArming): Promise<void> {
  let running = false
  let again = false
  let done = false
  let stop: () => void = () => undefined
  const attempt = async (): Promise<void> => {
    if (done) return
    if (running) {
      again = true
      return
    }
    running = true
    do {
      again = false
      done = (await arming.pass().catch(() => NOTHING_READ)).complete
    } while (again && !done)
    running = false
    if (done) stop()
  }
  stop = arming.onRetry(() => void attempt())
  return attempt()
}
