/**
 * Declared address roles (D1124): the pure rules `local-network` applies to the roles an
 * addon declares through `address-role-source`. The fixed four roles stay in
 * `hub-address.ts`; a declared role reuses their resolvers for `follow` and their address
 * check for what may be flagged, and adds only the flag storage and the fall-back rules.
 *
 * - A flag is stored per role id and never dropped because its declarer is gone: absence
 *   from the collection is not a deletion, the role is listed `orphaned`.
 * - A flagged set none of whose addresses is a current row falls back to the default (as
 *   `selectAppConnectionEndpoints` does), rather than resolving to nothing.
 */
import type { AddressRoleDecl, AddressRoleFollow } from './address-role-source.cap.js'
import { checkRoleAddress, type HubAddressCheck, type HubAddressRoles } from './hub-address.js'
import type { DeclaredRoleResolution } from './local-network.cap.js'

/** The operator's flags per declared role id; absent / empty = automatic. */
export type DeclaredRoleFlags = Readonly<Record<string, readonly string[]>>

/** What an unflagged role resolves to over the fixed roles; `connection` resolves to nothing (the client's own). */
export function followAddresses(
  follow: AddressRoleFollow,
  roles: HubAddressRoles,
): readonly string[] {
  switch (follow) {
    case 'connection':
      return []
    case 'appConnections':
      return roles.appConnections.resolved
    case 'publicEndpoint': {
      const url = roles.publicEndpoint.resolved
      return url === null ? [] : [url]
    }
    case 'internal': {
      const url = roles.internal.resolved
      return url === null ? [] : [url]
    }
  }
}

/**
 * One declared role's answer. `rows` is every address the hub knows now (detected and
 * custom); `fixed` the fixed roles' resolution, which `follow` reads.
 */
export function resolveDeclaredRole(
  roleId: string,
  decl: AddressRoleDecl | null,
  flagged: readonly string[],
  rows: ReadonlySet<string>,
  fixed: HubAddressRoles,
): DeclaredRoleResolution {
  const orphaned = decl === null && flagged.length > 0
  const live = flagged.filter((url) => rows.has(url))
  if (live.length > 0) {
    const used = decl?.cardinality === 'single' ? live.slice(0, 1) : live
    return {
      decl,
      roleId,
      flagged,
      resolved: used,
      source: 'flagged',
      orphaned,
    }
  }
  if (decl === null) return { decl, roleId, flagged, resolved: [], source: 'none', orphaned }
  const resolved = followAddresses(decl.default.follow, fixed)
  const source = decl.default.follow === 'connection' || resolved.length > 0 ? 'default' : 'none'
  return { decl, roleId, flagged, resolved, source, orphaned }
}

/** Every declared role plus every orphaned flag, declarations first (by id order given). */
export function resolveDeclaredRoles(
  decls: readonly AddressRoleDecl[],
  stored: DeclaredRoleFlags,
  rows: ReadonlySet<string>,
  fixed: HubAddressRoles,
): DeclaredRoleResolution[] {
  const declared = decls.map((d) => resolveDeclaredRole(d.id, d, stored[d.id] ?? [], rows, fixed))
  const known = new Set(decls.map((d) => d.id))
  const orphans = Object.entries(stored)
    .filter(([id, urls]) => !known.has(id) && urls.length > 0)
    .map(([id, urls]) => resolveDeclaredRole(id, null, urls, rows, fixed))
  return [...declared, ...orphans]
}

/** May `baseUrl` carry a declared role? No loopback, never the app link. */
export function checkDeclaredRoleAddress(baseUrl: string): HubAddressCheck {
  return checkRoleAddress('appConnections', baseUrl)
}

/**
 * Flag or unflag `baseUrl` for a declared role. A `single` role moves its flag; a `many`
 * role toggles inside its set. Unflagging the last address returns the role to automatic.
 * Returns a new record; the input is never changed.
 */
export function withDeclaredRoleFlag(
  stored: DeclaredRoleFlags,
  decl: AddressRoleDecl,
  baseUrl: string,
  enabled: boolean,
): DeclaredRoleFlags {
  const current = stored[decl.id] ?? []
  const without = current.filter((u) => u !== baseUrl)
  if (!enabled) return withDeclaredRoleSet(stored, decl.id, without)
  return withDeclaredRoleSet(
    stored,
    decl.id,
    decl.cardinality === 'single' ? [baseUrl] : [...without, baseUrl],
  )
}

/** Replace one role's flags; an empty set removes the key (automatic). */
export function withDeclaredRoleSet(
  stored: DeclaredRoleFlags,
  roleId: string,
  urls: readonly string[],
): DeclaredRoleFlags {
  const rest = Object.fromEntries(Object.entries(stored).filter(([id]) => id !== roleId))
  return urls.length === 0 ? rest : { ...rest, [roleId]: urls }
}
