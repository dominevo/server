/**
 * The ONE scope matcher (D892): every authorization decision about a verified
 * principal is a function of `principal.scopes`, here. It answers for a tRPC
 * procedure and for an addon's own HTTP surface (routes and data planes);
 * neither asks what kind of credential the principal came from.
 *
 * Order, the same on both surfaces:
 *   1. a `share-view` grant RESTRICTS the principal to its fail-closed
 *      perimeter — nothing else it holds is honoured;
 *   2. `'*'` passes;
 *   3. the capability / addon grants decide.
 */
import { METHOD_ACCESS_MAP } from '@dominevo/server/system'
import type {
  CredentialScope,
  CustomActionAuth,
  RouteAccess,
  ShareViewGrant,
  ShareViewKind,
  UserScope,
} from '@dominevo/types'
import {
  capabilityScopesOf,
  methodAccessForHttpMethod,
  scopesAllowAddon,
  scopesAllowAddonRoutes,
  scopesGrantAdmin,
  shareViewGrantOf,
  viewerHoldsRole,
  viewerScopeOf,
} from '@dominevo/types'
import { SHARE_DEVICES_HEADER, SHARE_KIND_HEADER } from '../../auth/addon-route-share-gate.js'
import { CORE_ROUTE_TIERS } from './core-route-tiers.js'
import { checkScopeAccess, type DeviceScopeLookup } from './scope-access.js'
import { checkShareViewAccess } from './share-view-access.js'

export type ProcedureVerdict =
  | { readonly ok: false; readonly reason: string }
  /** `'*'`: no further gate. */
  | { readonly ok: true; readonly mode: 'all' }
  /** Restricted to one share perimeter; the caller projects the answer to it. */
  | { readonly ok: true; readonly mode: 'share'; readonly grant: ShareViewGrant }
  /** Allowed by capability grants; the caller projects device enumerations to them. */
  | { readonly ok: true; readonly mode: 'scoped'; readonly scopes: readonly UserScope[] }

/**
 * May a principal holding `scopes` call the tRPC procedure at `path`?
 *
 * A hand-written core route (`auth.me`, `live.onEvent`) has no cap entry, so
 * its tier is pinned in `CORE_ROUTE_TIERS` by path. A route in neither table
 * is refused: authentication alone is never a tier (planning#857). A
 * share-view principal never reaches the core table — its allowlist is
 * enumerated.
 */
export function authorizeProcedure(
  scopes: readonly CredentialScope[],
  path: string,
  rawInput: unknown,
  lookup?: DeviceScopeLookup,
): ProcedureVerdict {
  const grant = shareViewGrantOf(scopes)
  if (grant !== null) {
    const result = checkShareViewAccess(grant, path, rawInput)
    return result.ok ? { ok: true, mode: 'share', grant } : { ok: false, reason: result.reason }
  }
  if (scopesGrantAdmin(scopes)) return { ok: true, mode: 'all' }
  const capability = capabilityScopesOf(scopes)
  if (path in METHOD_ACCESS_MAP) {
    const result = checkScopeAccess(capability, path, rawInput, lookup)
    if (!result.ok) return { ok: false, reason: result.reason }
  } else {
    // The hub mounts every procedure under a namespace (`auth.me`); a path with
    // no dot is a router exercised on its own (a spec), never a hub route —
    // `core-route-tiers.spec.ts` proves the real router has none.
    if (path.includes('.')) {
      const tier = CORE_ROUTE_TIERS.get(path)
      if (tier === undefined) return { ok: false, reason: `no tier is pinned for ${path}` }
      if (tier === 'admin') return { ok: false, reason: 'Admin required' }
    }
  }
  return { ok: true, mode: 'scoped', scopes: capability }
}

/**
 * Does a principal holding `scopes` pass the ADMIN tier of the method at
 * `path`? The admin scope does; a viewer does only on a cap method whose role
 * is a feature it was granted ({@link viewerPassesAdminTier}). The one answer
 * `adminProcedure` and the API catalog share.
 */
export function passesAdminTier(scopes: readonly CredentialScope[], path: string): boolean {
  return scopesGrantAdmin(scopes) || viewerPassesAdminTier(scopes, path)
}

/**
 * May a principal holding `scopes` call a hub-served HTTP route that is
 * admin-only (a backup download, a log export)? A share-view grant is
 * restricted to its perimeter and never reaches one; otherwise the admin
 * scope decides.
 */
export function authorizeHubAdminRoute(scopes: readonly CredentialScope[]): boolean {
  if (shareViewGrantOf(scopes) !== null) return false
  return scopesGrantAdmin(scopes)
}

/** The tier a custom action declares (`addons.custom`). */
export type CustomActionLevel = CustomActionAuth

export interface CustomActionAuthInput {
  readonly scopes: readonly CredentialScope[]
  readonly level: CustomActionLevel
  /** True for an interactive, non-admin login session (a person, not a token or agent). */
  readonly personSession: boolean
}

/**
 * May a principal run a custom action declared at `level`? (planning#857)
 * - `public` and `viewer`: anyone authenticated, a non-admin person included;
 * - `protected`: an admin, or a non-person principal (token, agent, internal);
 * - `admin`: the admin scope.
 */
export function authorizeCustomAction(input: CustomActionAuthInput): boolean {
  const { scopes, level, personSession } = input
  if (level === 'public' || level === 'viewer') return true
  if (level === 'protected' && !personSession) return true
  return scopesGrantAdmin(scopes)
}

/**
 * May a VIEWER (D921) pass the admin tier of the cap method at `path`? Only
 * when the method's role is a feature the viewer was granted (or explicitly
 * `viewer`). `adminProcedure` asks this AFTER `protectedProcedure` ran the
 * matcher, which already required the role and every named device; a
 * hand-written admin route has no cap entry and is never passed.
 */
export function viewerPassesAdminTier(scopes: readonly CredentialScope[], path: string): boolean {
  const viewer = viewerScopeOf(capabilityScopesOf(scopes))
  if (viewer === null) return false
  const meta = METHOD_ACCESS_MAP[path]
  if (meta === undefined || meta.role === 'admin') return false
  return viewerHoldsRole(viewer, meta.role)
}

export interface AddonRouteTarget {
  readonly addonId: string
  /** The request's HTTP verb — maps onto the `MethodAccess` vocabulary. */
  readonly method: string
  /** The route's / data plane's declared access. Never `'public'`. */
  readonly access: Exclude<RouteAccess, 'public'>
  /** The share kinds a data plane opted in to. Absent for a control route: no share link reaches one. */
  readonly share?: readonly ShareViewKind[]
}

export type AddonRouteVerdict =
  | {
      readonly ok: true
      /** For a share principal: the scope the HUB forwards to the plane, in headers it alone writes. */
      readonly shareHeaders: Readonly<Record<string, string>> | null
    }
  | {
      readonly ok: false
      readonly status: 403
      readonly error: string
      /** Why, for the refusal's log line. */
      readonly reason: string
    }

export interface AddonRouteAuthInput {
  readonly scopes: readonly CredentialScope[]
  readonly target: AddonRouteTarget
  /** True for an interactive, non-admin login session (a person, not a token or agent). */
  readonly personSession: boolean
}

/** May a principal holding `scopes` reach `/addon/<addonId>/…` with this verb? */
export function authorizeAddonRoute(input: AddonRouteAuthInput): AddonRouteVerdict {
  const { scopes, target, personSession } = input
  const grant = shareViewGrantOf(scopes)
  if (grant !== null) {
    if (!(target.share ?? []).includes(grant.kind)) {
      return {
        ok: false,
        status: 403,
        error: 'Share token not accepted here',
        reason: `share-view ${grant.kind} not accepted by ${target.addonId}`,
      }
    }
    return {
      ok: true,
      shareHeaders: {
        [SHARE_KIND_HEADER]: grant.kind,
        [SHARE_DEVICES_HEADER]: grant.deviceIds.join(','),
      },
    }
  }
  if (scopesGrantAdmin(scopes)) return { ok: true, shareHeaders: null }
  if (target.access === 'admin') {
    return { ok: false, status: 403, error: 'Admin required', reason: 'admin route' }
  }
  // `viewer` is the tier a client app's own login reaches; `authenticated` is
  // not (planning#857). Every other principal falls through to its scopes.
  if (personSession && target.access === 'viewer') {
    return { ok: true, shareHeaders: null }
  }
  const access = methodAccessForHttpMethod(target.method)
  if (
    scopesAllowAddonRoutes(scopes, access) ||
    scopesAllowAddon(
      capabilityScopesOf(scopes).flatMap((s) => (s.type === 'viewer' ? [] : [s])),
      target.addonId,
      access,
    )
  ) {
    return { ok: true, shareHeaders: null }
  }
  return {
    ok: false,
    status: 403,
    error: 'Token scope mismatch',
    reason: `holds no addon:${target.addonId}[${access}] grant`,
  }
}
