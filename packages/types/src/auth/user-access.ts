/**
 * What a person may do (planning#857 P2, D1130): an admin, or a list of grant
 * items. It replaces the D921 viewer row (`allow` / `block` / `features`).
 *
 *   - `device`: the device and all its functions and children (the ancestor
 *     walk; unknown parentage fails closed);
 *   - `all-devices`: every device, and every device added later;
 *   - `app`: every user function of one addon — its user routes, its cap
 *     methods labelled `app`, its addon page and its `protected` custom
 *     actions. Never the addon's admin settings.
 *
 * A method's label (`public | admin | device | baseline | app`) is resolved by
 * {@link resolveMethodRole} from the cap definition and written by codegen into
 * `METHOD_ACCESS_MAP[path]`, the one table the matcher reads.
 *
 * Pure: no I/O.
 */
import { z } from 'zod'

export const GrantItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all-devices') }),
  z.object({
    kind: z.literal('device'),
    deviceId: z.number().int().nonnegative(),
  }),
  z.object({ kind: z.literal('app'), addonId: z.string().min(1) }),
  z.object({
    kind: z.literal('feature'),
    featureId: z.string().min(1),
    effect: z.enum(['grant', 'revoke']),
  }),
])
export type GrantItem = z.infer<typeof GrantItemSchema>

export const UserAccessSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('admin') }),
  z.object({ kind: z.literal('grants'), items: z.array(GrantItemSchema) }),
])
export type UserAccess = z.infer<typeof UserAccessSchema>

/**
 * The scope row a person's grants travel as, on a stored user and on a session
 * (the one permission vocabulary, D892). A principal that holds it is decided
 * by the grant rules ALONE — any other capability row it carries is ignored.
 */
export const GrantsScopeSchema = z.object({
  type: z.literal('grants'),
  items: z.array(GrantItemSchema),
})
export type GrantsScope = z.infer<typeof GrantsScopeSchema>

/** A new non-admin person starts with no grant at all. */
export const NO_GRANTS_ACCESS: UserAccess = { kind: 'grants', items: [] }

/** What a method is for a person. */
export const METHOD_ROLES = ['public', 'admin', 'device', 'baseline', 'app', 'feature'] as const
export type MethodRole = (typeof METHOD_ROLES)[number]

/** The explicit label a cap author writes (method- or cap-level). `app` names the owning addon. */
export type MethodRoleDecl =
  | 'admin'
  | 'device'
  | 'baseline'
  | { readonly app: string }
  | { readonly feature: string }

/** A resolved label: the role, and the addon an `app` role belongs to. */
export interface ResolvedMethodRole {
  readonly role: MethodRole
  readonly appAddonId: string | null
  /** The feature a `feature` role needs; absent for every other role. */
  readonly featureId?: string
}

function resolveDecl(decl: MethodRoleDecl): ResolvedMethodRole {
  if (typeof decl === 'string') return { role: decl, appAddonId: null }
  if ('feature' in decl) return { role: 'feature', appAddonId: null, featureId: decl.feature }
  return { role: 'app', appAddonId: decl.app }
}

/** The inputs {@link resolveMethodRole} reads. */
export interface MethodRoleSource {
  readonly capScope: 'device' | 'system'
  readonly capRole: MethodRoleDecl | undefined
  readonly methodRole: MethodRoleDecl | undefined
  readonly auth: string
}

/**
 * The label of one method. Explicit wins (method, then cap). Otherwise:
 * `public` stays public, `admin` stays admin, a `protected` method of a DEVICE
 * cap is `device` (a read or an actuation of one device), and a `protected`
 * method of a SYSTEM cap is admin until someone labels it `baseline` or `app` —
 * a system method reaches the whole installation, so it joins a person's
 * reach only by a reviewed decision.
 */
export function resolveMethodRole(src: MethodRoleSource): ResolvedMethodRole {
  if (src.methodRole !== undefined) return resolveDecl(src.methodRole)
  if (src.capRole !== undefined) return resolveDecl(src.capRole)
  if (src.auth === 'public') return { role: 'public', appAddonId: null }
  if (src.auth === 'admin' || src.auth === 'superAdmin') return { role: 'admin', appAddonId: null }
  return {
    role: src.capScope === 'device' ? 'device' : 'admin',
    appAddonId: null,
  }
}

/**
 * Resolves a device to its ancestors (parent, grandparent, …), or `null` when
 * the device is UNKNOWN to the persisted mirror — "no parent" and "we cannot
 * tell" are different answers here.
 */
export type GrantAncestorLookup = (deviceId: number) => readonly number[] | null

/** Does the item list hold `all-devices`? */
export function grantsAllDevices(items: readonly GrantItem[]): boolean {
  return items.some((item) => item.kind === 'all-devices')
}

/**
 * Is `deviceId` covered by the items? `all-devices` covers it, even a device
 * the mirror has not seen yet. Otherwise the device and its ancestors form one
 * chain and a `device` item naming any link covers it, so a camera's children
 * follow it. Unknown parentage fails closed: the device is covered only when an
 * item names it itself.
 */
export function grantsCoverDevice(
  items: readonly GrantItem[],
  deviceId: number,
  ancestors: GrantAncestorLookup | undefined,
): boolean {
  if (grantsAllDevices(items)) return true
  const named = new Set<number>()
  for (const item of items) if (item.kind === 'device') named.add(item.deviceId)
  const known = ancestors?.(deviceId) ?? null
  if (known === null) return named.has(deviceId)
  return [deviceId, ...known].some((id) => named.has(id))
}

/** Does the item list hold the `app` item of this addon? */
export function grantsHoldApp(items: readonly GrantItem[], addonId: string): boolean {
  return items.some((item) => item.kind === 'app' && item.addonId === addonId)
}

/** The addons a list opens, in order, once each. */
export function appsOfGrants(items: readonly GrantItem[]): readonly string[] {
  const out: string[] = []
  for (const item of items) {
    if (item.kind === 'app' && !out.includes(item.addonId)) out.push(item.addonId)
  }
  return out
}

/** Does a person's grant list satisfy the label (`app` needs the addon it names)? */
export function grantsHoldRole(
  items: readonly GrantItem[],
  role: MethodRole,
  appAddonId: string | null,
): boolean {
  switch (role) {
    case 'public':
    case 'device':
    case 'baseline':
      return true
    case 'admin':
      return false
    case 'app':
      return appAddonId !== null && grantsHoldApp(items, appAddonId)
    case 'feature':
      // Enforced through the effective-feature set (needs the catalog); fail closed here.
      return false
  }
}

/** The scope row a user's access is stored and carried as: an admin has none. */
export function scopesOfAccess(access: UserAccess): readonly GrantsScope[] {
  return access.kind === 'admin' ? [] : [{ type: 'grants', items: access.items }]
}

/** What a stored user may do: `admin`, or the items of its grants row (none when it has no row). */
export function accessOfUser(user: {
  readonly isAdmin: boolean
  readonly scopes: readonly {
    readonly type: string
    readonly items?: readonly GrantItem[]
  }[]
}): UserAccess {
  if (user.isAdmin) return { kind: 'admin' }
  for (const s of user.scopes)
    if (s.type === 'grants') return { kind: 'grants', items: [...(s.items ?? [])] }
  return NO_GRANTS_ACCESS
}
