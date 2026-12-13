/**
 * access-model — what the Access tab shows and writes, pure: a person's role and device access, the
 * permissions the catalog declares with their state for that person, and the exact access a role change
 * or a permission change stores. Precedence is the hub's: the person's own override, then the viewer
 * role's override, then the addon's default.
 */
import type {
  FeatureEffect,
  FeatureEntry,
  GrantItem,
  LoginSession,
  RoleOverrides,
  UserSummary,
} from './system-schemas.js'

export type UserRole = 'admin' | 'viewer'

export function roleOf(user: UserSummary): UserRole {
  return user.isAdmin ? 'admin' : 'viewer'
}

export type DeviceAccess =
  | { readonly kind: 'admin' }
  | { readonly kind: 'all' }
  | { readonly kind: 'devices'; readonly count: number }
  /** A viewer nobody has given any device yet. */
  | { readonly kind: 'none' }
  /** The stored grants hold something this app cannot read. */
  | { readonly kind: 'unknown' }

export function deviceAccessOf(user: UserSummary): DeviceAccess {
  if (user.isAdmin) return { kind: 'admin' }
  if (user.grants === null) return { kind: 'unknown' }
  if (user.grants.some((item) => item.kind === 'all-devices')) return { kind: 'all' }
  const count = new Set(user.grants.flatMap((i) => (i.kind === 'device' ? [i.deviceId] : []))).size
  return count === 0 ? { kind: 'none' } : { kind: 'devices', count }
}

/** What `userManagement.setUserAccess` takes. */
export type UserAccess =
  | { readonly kind: 'admin' }
  | { readonly kind: 'grants'; readonly items: readonly GrantItem[] }

/** A role change, as the two writes it takes: the admin flag, then the access. */
export interface RoleChange {
  readonly role: UserRole
  readonly isAdmin: boolean
  readonly access: UserAccess
}

const ALL_DEVICES: readonly GrantItem[] = [{ kind: 'all-devices' }]

/**
 * The other role for this person, or `null` when it cannot be offered: an account without a password
 * cannot be an administrator, and grants this app cannot read are never written back.
 * A new viewer keeps the grants the record already holds, else sees every device.
 */
export function roleChangeOf(user: UserSummary): RoleChange | null {
  if (!user.isAdmin) {
    return user.hasPassword ? { role: 'admin', isAdmin: true, access: { kind: 'admin' } } : null
  }
  if (user.grants === null) return null
  const items = user.grants.length === 0 ? ALL_DEVICES : user.grants
  return { role: 'viewer', isAdmin: false, access: { kind: 'grants', items } }
}

/** One permission, as it stands for one person. */
export interface GrantRow {
  readonly entry: FeatureEntry
  /** The state without the person's own override. */
  readonly defaultOn: boolean
  readonly on: boolean
  /** The person holds an override of their own for it. */
  readonly overridden: boolean
}
/** One app: its root, then its features. */
export interface GrantGroup {
  readonly appId: string
  readonly root: GrantRow | null
  readonly features: readonly GrantRow[]
}

function effectsOf(items: readonly GrantItem[]): Readonly<Record<string, FeatureEffect>> {
  const out: Record<string, FeatureEffect> = {}
  for (const item of items) if (item.kind === 'feature') out[item.featureId] = item.effect
  return out
}

function grantRow(
  entry: FeatureEntry,
  role: RoleOverrides,
  own: Readonly<Record<string, FeatureEffect>>,
): GrantRow {
  const roleEffect = role[entry.id]
  const defaultOn = roleEffect === undefined ? entry.viewerDefault : roleEffect === 'grant'
  const ownEffect = own[entry.id]
  return {
    entry,
    defaultOn,
    on: ownEffect === undefined ? defaultOn : ownEffect === 'grant',
    overridden: ownEffect !== undefined,
  }
}

/** The catalog grouped by app, in the order apps first appear, with each permission's state for the person. */
export function buildGrantGroups(
  catalog: readonly FeatureEntry[],
  roleOverrides: RoleOverrides,
  grants: readonly GrantItem[],
): readonly GrantGroup[] {
  const own = effectsOf(grants)
  const order: string[] = []
  const roots = new Map<string, GrantRow>()
  const features = new Map<string, GrantRow[]>()
  for (const entry of catalog) {
    if (!order.includes(entry.app)) order.push(entry.app)
    const row = grantRow(entry, roleOverrides, own)
    if (entry.kind === 'app-root') roots.set(entry.app, row)
    else features.set(entry.app, [...(features.get(entry.app) ?? []), row])
  }
  return order.map((appId) => ({
    appId,
    root: roots.get(appId) ?? null,
    features: features.get(appId) ?? [],
  }))
}

/**
 * The person's grants after flipping one permission. Flipping back to the default removes the override
 * instead of storing one that says the same; every other item keeps its place.
 */
export function grantsAfterToggle(
  grants: readonly GrantItem[],
  row: GrantRow,
): readonly GrantItem[] {
  const wanted = !row.on
  const rest = grants.filter(
    (item) => !(item.kind === 'feature' && item.featureId === row.entry.id),
  )
  if (wanted === row.defaultOn) return rest
  return [
    ...rest,
    {
      kind: 'feature',
      featureId: row.entry.id,
      effect: wanted ? 'grant' : 'revoke',
    },
  ]
}

/** Most recently used first; a session never used sorts by when it was created. */
export function sortSessions(sessions: readonly LoginSession[]): readonly LoginSession[] {
  const stamp = (s: LoginSession): number => s.lastUsedAt ?? s.createdAt
  return [...sessions].sort((a, b) => stamp(b) - stamp(a))
}

export function sessionsOfUser(
  sessions: readonly LoginSession[],
  userId: string,
): readonly LoginSession[] {
  return sortSessions(sessions.filter((s) => s.userId === userId))
}

/** The shortest password the web Admin accepts for a new account. */
export const MIN_PASSWORD_LENGTH = 8
const MAX_USERNAME_LENGTH = 128

export type NewUserProblem = 'username-required' | 'username-invalid' | 'password-short'

/** Why a new account cannot be sent, or `null` when it can. The hub checks again. */
export function newUserProblem(username: string, password: string): NewUserProblem | null {
  const name = username.trim()
  if (name === '') return 'username-required'
  // eslint-disable-next-line no-control-regex -- a control character in a name is the thing refused
  if (name.length > MAX_USERNAME_LENGTH || /[\u0000-\u001f\u007f]/.test(name)) {
    return 'username-invalid'
  }
  return password.length < MIN_PASSWORD_LENGTH ? 'password-short' : null
}

const MS_PER_SECOND = 1_000
const ISO_DAY_LENGTH = 10

/** Seconds since a moment, never negative (a clock a little ahead reads as "now"). */
export function secondsSince(atMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - atMs) / MS_PER_SECOND))
}

/** A moment as its calendar day (`2026-03-01`), or `null` when it is not a date. */
export function dayText(atMs: number | null): string | null {
  if (atMs === null) return null
  const date = new Date(atMs)
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, ISO_DAY_LENGTH)
}
