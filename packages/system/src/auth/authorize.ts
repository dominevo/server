/**
 * `authorize(principal, target)` — the ONE door (D892, D1118, planning#857 P1).
 *
 * Every authorization decision about a verified principal is a function of
 * its scopes, here: a tRPC procedure, an addon's own HTTP surface, a hub-served
 * HTTP route, a custom action, the admin tier of a cap method, and a mesh
 * action another NODE asks for. No call site reads a scope matcher on its own;
 * the guard `check-auth-single-verifier` refuses an import of the pieces below.
 *
 * Order, the same for every target:
 *   1. a node principal is decided on `mesh-action` only, and a person or token
 *      never on a mesh action;
 *   2. a `share-view` grant RESTRICTS the principal to its fail-closed
 *      perimeter — nothing else it holds is honoured;
 *   3. `'*'` passes;
 *   4. the capability / addon grants decide.
 *
 * Pure and synchronous: the device-ancestry lookup is injected on a
 * `procedure` target. A route in no table is refused — authentication alone is
 * never a tier (planning#857).
 */
import type {
  CredentialScope,
  CustomActionAuth,
  RouteAccess,
  ShareViewGrant,
  ShareViewKind,
  UserScope,
} from '@dominevo/types'
import {
  ADMIN_SCOPE,
  capabilityScopesOf,
  grantItemsOf,
  grantsHoldRole,
  METHOD_ACCESS_MAP,
  methodAccessForHttpMethod,
  scopesAllowAddon,
  scopesAllowAddonRoutes,
  scopesAllowDeviceExtension,
  shareViewGrantOf,
} from '@dominevo/types'
import { CORE_ROUTE_TIERS } from './core-route-tiers.js'
import { effectiveFeaturesOfItems } from './effective-features.js'
import { ownPhoneReachOf } from './own-phone-reach.js'
import {
  checkScopeAccess,
  deviceRefusal,
  type DeviceScopeLookup,
  isOwnedDeviceVisible,
  referencedDeviceIds,
} from './scope-access.js'
import { SHARE_DEVICES_HEADER, SHARE_KIND_HEADER } from './share-gate-headers.js'
import {
  checkShareViewAccess,
  isShareViewTalkMethod,
  LIVE_VIEW_TOKEN_METHODS,
} from './share-view-access.js'

/** What `authorize` reads of a verified credential (a structural slice of the backend's `Principal`). */
export interface AuthPrincipal {
  readonly subjectId: string
  readonly scopes: readonly CredentialScope[]
  /** `scopes` holds `'*'`. */
  readonly isAdmin: boolean
  /** A person signed in through a login session (not a token, agent or internal caller). */
  readonly interactive: boolean
  /** Only on a live-view token (planning#1439): it reaches the media plane, which no share link does. */
  readonly liveViewTokenId?: string
  /** The grant the live-view token is tied to (D1336). */
  readonly liveViewGrantRef?: string
}

/**
 * Another mesh node, as the gate that received its packet knows it. `certified`
 * is the transport's answer (`verifiedPeer`, D857), read by the gate; the
 * certificate check itself never moves here.
 */
export interface NodePrincipal {
  readonly kind: 'node'
  readonly subjectId: string
  readonly nodeId: string
  readonly certified: boolean
}

export type AuthSubject = AuthPrincipal | NodePrincipal

export function nodePrincipal(nodeId: string, certified: boolean): NodePrincipal {
  return { kind: 'node', subjectId: `node:${nodeId}`, nodeId, certified }
}

function isNodePrincipal(subject: AuthSubject): subject is NodePrincipal {
  return 'kind' in subject && subject.kind === 'node'
}

/** The tier a custom action declares (`addons.custom`). */
export type CustomActionLevel = CustomActionAuth

export type MeshHost = 'hub' | 'agent'

export type AuthTarget =
  | {
      readonly kind: 'procedure'
      readonly path: string
      readonly input: unknown
      readonly lookup?: DeviceScopeLookup
      /**
       * The caller already proved, through ANOTHER subject's verdict on this same call, that it
       * may reach every device the request names (a device credential's owner, planning#1334).
       * The ownership gate and the device-reference gate are then skipped; the capability
       * grants of the principal itself still decide, exactly as narrow as before.
       */
      readonly deviceReachProven?: true
    }
  /** The ADMIN tier of the cap method at `path` (`adminProcedure`, the API catalog). */
  | { readonly kind: 'admin-tier'; readonly path: string }
  /** A hub-served HTTP route (backup, log export). */
  | { readonly kind: 'hub-route'; readonly tier: 'authenticated' | 'admin' }
  /** An upload route: admin by the principal's own `isAdmin`, not by its scope set. */
  | { readonly kind: 'upload-route' }
  /** Does the subject's scope set hold `'*'`? ok = yes (a mint's reauth gate, an escalation bypass). */
  | { readonly kind: 'admin-scope' }
  | {
      readonly kind: 'addon-route'
      readonly addonId: string
      /** The request's HTTP verb — maps onto the `MethodAccess` vocabulary. */
      readonly method: string
      /** The route's / data plane's declared access. Never `'public'`. */
      readonly access: Exclude<RouteAccess, 'public'>
      /** The share kinds a data plane opted in to. Absent for a control route. */
      readonly share?: readonly ShareViewKind[]
      /** The feature a person needs on an `authenticated` route; absent = admin only. */
      readonly feature?: string
      /** The route / plane declares it serves a native extension's device credential (planning#1285). */
      readonly deviceExtension?: boolean
      /** The plane serves a live-view token too: every request on it is judged by camera (planning#1368). */
      readonly liveView?: boolean
    }
  | {
      readonly kind: 'custom-action'
      readonly addonId: string
      readonly level: CustomActionLevel
      /** The feature a person needs on a `protected` action; absent = admin only. */
      readonly feature?: string
    }
  /** An action or event (`event:<name>`) another node sends to this one. */
  | {
      readonly kind: 'mesh-action'
      readonly host: MeshHost
      readonly action: string
    }

/** Why a verdict refused, for a caller that must answer differently (the mesh gate). */
export type AuthDenial = 'scope' | 'mesh-forbidden-action' | 'mesh-uncertified'

export type AuthVerdict =
  | {
      readonly ok: false
      readonly status: 401 | 403
      readonly reason: string
      /** The message the caller's refusal carries. */
      readonly error: string
      readonly denial: AuthDenial
    }
  /** `'*'` (or a node on an allowed action): no further gate. */
  | {
      readonly ok: true
      readonly projection: 'all'
      readonly shareHeaders: null
    }
  /** Restricted to one share perimeter; the caller projects the answer to it. */
  | {
      readonly ok: true
      readonly projection: 'share'
      readonly grant: ShareViewGrant
      /** For an addon route: the scope the HUB forwards to the plane, in headers it alone writes. */
      readonly shareHeaders: Readonly<Record<string, string>> | null
    }
  /** Allowed by capability grants; the caller projects device enumerations to them. */
  | {
      readonly ok: true
      readonly projection: 'grants'
      readonly scopes: readonly UserScope[]
      readonly shareHeaders: null
    }

const ALLOW_ALL: AuthVerdict = {
  ok: true,
  projection: 'all',
  shareHeaders: null,
}

function refuse(reason: string, error: string = reason, denial: AuthDenial = 'scope'): AuthVerdict {
  return { ok: false, status: 403, reason, error, denial }
}

export function authorize(subject: AuthSubject, target: AuthTarget): AuthVerdict {
  if (isNodePrincipal(subject)) {
    return target.kind === 'mesh-action'
      ? authorizeMeshAction(subject, target.host, target.action)
      : refuse(`a mesh node holds no ${target.kind} access`)
  }
  switch (target.kind) {
    case 'procedure':
      return authorizeProcedure(
        subject,
        target.path,
        target.input,
        target.lookup,
        target.deviceReachProven === true,
      )
    case 'admin-tier':
      return authorizeAdminTier(subject.scopes, target.path)
    case 'hub-route':
      return authorizeHubRoute(subject.scopes, target.tier)
    case 'upload-route':
      return subject.isAdmin ? ALLOW_ALL : refuse('Admin required')
    case 'admin-scope':
      return holdsAdminScope(subject.scopes) ? ALLOW_ALL : refuse('Admin scope required')
    case 'addon-route':
      return authorizeAddonRoute(subject, target)
    case 'custom-action':
      return authorizeCustomAction(subject, target.level, target.feature)
    case 'mesh-action':
      return refuse('only a mesh node may ask for a mesh action')
  }
}

// ── mesh ────────────────────────────────────────────────────────────

/**
 * Services and actions no other node ever calls on the hub. `$process` spawns
 * runners with an arbitrary environment (code execution); `$node` is
 * Moleculer's introspection; `setLogLevel` is an operator action the hub
 * issues itself; `getRecentEvents` reads the events of the whole cluster, and
 * no node asks for them.
 */
const HUB_FORBIDDEN_SERVICES: ReadonlySet<string> = new Set(['$process', '$node'])
const HUB_FORBIDDEN_ACTIONS: ReadonlySet<string> = new Set([
  '$hub.setLogLevel',
  '$hub.getRecentEvents',
])
/** Moleculer introspection — never from another node, on an agent either. */
const AGENT_FORBIDDEN_SERVICES: ReadonlySet<string> = new Set(['$node'])

function meshActionForbidden(host: MeshHost, action: string): boolean {
  const dot = action.indexOf('.')
  const service = dot > 0 ? action.slice(0, dot) : null
  if (host === 'agent') return service !== null && AGENT_FORBIDDEN_SERVICES.has(service)
  if (HUB_FORBIDDEN_ACTIONS.has(action)) return true
  return service !== null && HUB_FORBIDDEN_SERVICES.has(service)
}

function authorizeMeshAction(node: NodePrincipal, host: MeshHost, action: string): AuthVerdict {
  if (meshActionForbidden(host, action)) {
    return refuse(
      `"${action}" is not callable from another node (caller "${node.nodeId}")`,
      `"${action}" is not callable from another node (caller "${node.nodeId}")`,
      'mesh-forbidden-action',
    )
  }
  if (!node.certified) {
    return {
      ok: false,
      status: 401,
      reason: `node "${node.nodeId}" holds no verified mesh certificate`,
      error: `node "${node.nodeId}" holds no valid mesh certificate`,
      denial: 'mesh-uncertified',
    }
  }
  return ALLOW_ALL
}

// ── tRPC procedure ──────────────────────────────────────────────────

/**
 * A hand-written core route (`auth.me`, `live.onEvent`) has no cap entry, so
 * its tier is pinned in `CORE_ROUTE_TIERS` by path. A route in neither table
 * is refused. A share-view principal never reaches the core table — its
 * allowlist is enumerated.
 */
function authorizeProcedure(
  subject: AuthPrincipal,
  path: string,
  rawInput: unknown,
  lookup: DeviceScopeLookup | undefined,
  deviceReachProven: boolean,
): AuthVerdict {
  const { scopes } = subject
  const grant = shareViewGrantOf(scopes)
  // A share link is an EXPLICIT grant of exactly the devices it names: it is
  // decided by its own allowlist and returns BEFORE the ownership gate below, so
  // an owner who mints a link on an owned device shares it with whoever holds
  // the link (planning#946).
  if (grant !== null) {
    // Talk of a tied view goes over the media connection and the talk plane, which the grant ends
    // or which are judged per request. A session opened through the API would be held by neither.
    if (subject.liveViewGrantRef !== undefined && isShareViewTalkMethod(path)) {
      return refuse(`'${path}' is not available to a live view tied to a grant`)
    }
    const result =
      subject.liveViewTokenId !== undefined && LIVE_VIEW_TOKEN_METHODS.has(path)
        ? ({ ok: true } as const)
        : checkShareViewAccess(grant, path, rawInput)
    return result.ok
      ? { ok: true, projection: 'share', grant, shareHeaders: null }
      : refuse(result.reason)
  }
  if (holdsAdminScope(scopes)) return ALLOW_ALL
  // An owned device is the owner's, admins' and grantees' alone — decided
  // before any scope can widen it (planning#946).
  for (const deviceId of deviceReachProven ? [] : referencedDeviceIds(path, rawInput)) {
    if (isOwnedDeviceVisible(subject.subjectId, false, deviceId, lookup) === false) {
      return refuse(deviceRefusal(deviceId))
    }
  }
  const ownPhone = ownPhoneReachOf(subject.subjectId, path, rawInput, lookup)
  // What else an own-phone call names passes the ownership gate like any named device.
  for (const deviceId of ownPhone?.otherDevices ?? []) {
    if (isOwnedDeviceVisible(subject.subjectId, false, deviceId, lookup) === false) {
      return refuse(deviceRefusal(deviceId))
    }
  }
  const capability = capabilityScopesOf(scopes)
  if (path in METHOD_ACCESS_MAP) {
    const result = checkScopeAccess(capability, path, rawInput, lookup, deviceReachProven, ownPhone)
    if (!result.ok) return refuse(result.reason)
  } else {
    // The hub mounts every procedure under a namespace (`auth.me`); a path with
    // no dot is a router exercised on its own (a spec), never a hub route —
    // `core-route-tiers.spec.ts` proves the real router has none.
    if (path.includes('.')) {
      const tier = CORE_ROUTE_TIERS.get(path)
      if (tier === undefined) return refuse(`no tier is pinned for ${path}`)
      if (tier === 'admin') return refuse('Admin required')
    }
  }
  return {
    ok: true,
    projection: 'grants',
    scopes: capability,
    shareHeaders: null,
  }
}

/**
 * The admin scope passes; a viewer does only on a cap method whose role is a
 * feature it was granted. `adminProcedure` asks this AFTER the procedure
 * target ran, which already required the role and every named device; a
 * hand-written admin route has no cap entry and is never passed.
 */
function authorizeAdminTier(scopes: readonly CredentialScope[], path: string): AuthVerdict {
  if (holdsAdminScope(scopes)) return ALLOW_ALL
  const items = grantItemsOf(capabilityScopesOf(scopes))
  const meta = METHOD_ACCESS_MAP[path]
  if (
    items !== null &&
    meta !== undefined &&
    meta.role !== 'admin' &&
    grantsHoldRole(meta.role, meta.featureId, effectiveFeaturesOfItems(items))
  ) {
    return {
      ok: true,
      projection: 'grants',
      scopes: capabilityScopesOf(scopes),
      shareHeaders: null,
    }
  }
  return refuse('Admin required')
}

// ── hub-served HTTP route ───────────────────────────────────────────

/**
 * A share-view grant is restricted to its perimeter and never reaches a hub
 * route; an `admin` route then needs the admin scope.
 */
function authorizeHubRoute(
  scopes: readonly CredentialScope[],
  tier: 'authenticated' | 'admin',
): AuthVerdict {
  if (shareViewGrantOf(scopes) !== null) return refuse('Admin required')
  if (tier === 'authenticated' || holdsAdminScope(scopes)) return ALLOW_ALL
  return refuse('Admin required')
}

// ── addon route ─────────────────────────────────────────────────────

type AddonRouteTarget = Extract<AuthTarget, { kind: 'addon-route' }>

function authorizeAddonRoute(principal: AuthPrincipal, target: AddonRouteTarget): AuthVerdict {
  const { scopes } = principal
  const personSession = principal.interactive && !principal.isAdmin
  const grant = shareViewGrantOf(scopes)
  if (grant !== null) {
    const liveView = target.liveView === true && principal.liveViewTokenId !== undefined
    if (!liveView && !(target.share ?? []).includes(grant.kind)) {
      return refuse(
        `share-view ${grant.kind} not accepted by ${target.addonId}`,
        'Share token not accepted here',
      )
    }
    return {
      ok: true,
      projection: 'share',
      grant,
      shareHeaders: {
        [SHARE_KIND_HEADER]: grant.kind,
        [SHARE_DEVICES_HEADER]: grant.deviceIds.join(','),
      },
    }
  }
  // A device credential reaches ONLY the routes that declare it: every other grant it holds
  // is for tRPC, and never makes it a person on an addon route.
  if (scopesAllowDeviceExtension(scopes)) {
    if (target.deviceExtension === true && target.access !== 'admin') return ALLOW_ALL
    return refuse(
      `a device credential does not reach ${target.addonId}'s ${target.access} route`,
      'Token scope mismatch',
    )
  }
  if (holdsAdminScope(scopes)) return ALLOW_ALL
  if (target.access === 'admin') return refuse('admin route', 'Admin required')
  // `viewer` is the tier a client app's own login reaches; `authenticated` is
  // reached by a person only when it holds the feature the route declares
  // (planning#921), and by an admin otherwise. Every other principal falls
  // through to its scopes.
  if (personSession && target.access === 'viewer') return ALLOW_ALL
  const items = grantItemsOf(capabilityScopesOf(scopes))
  if (
    personSession &&
    items !== null &&
    target.feature !== undefined &&
    effectiveFeaturesOfItems(items).has(target.feature)
  ) {
    return ALLOW_ALL
  }
  const access = methodAccessForHttpMethod(target.method)
  if (
    scopesAllowAddonRoutes(scopes, access) ||
    scopesAllowAddon(
      capabilityScopesOf(scopes).flatMap((s) => (s.type === 'grants' ? [] : [s])),
      target.addonId,
      access,
    )
  ) {
    return ALLOW_ALL
  }
  if (personSession && target.access === 'authenticated' && target.feature !== undefined) {
    const named = `needs the '${target.feature}' feature, which this person does not have`
    return refuse(`route ${named}`, `This route ${named}`)
  }
  return refuse(`holds no addon:${target.addonId}[${access}] grant`, 'Token scope mismatch')
}

// ── custom action ───────────────────────────────────────────────────

/**
 * - `public` and `viewer`: anyone authenticated, a non-admin person included;
 * - `protected`: an admin, a non-person principal (token, agent, internal), or a
 *   person holding the action's feature (none declared: admin only);
 * - `admin`: the admin scope.
 */
function authorizeCustomAction(
  principal: AuthPrincipal,
  level: CustomActionLevel,
  feature: string | undefined,
): AuthVerdict {
  const personSession = principal.interactive && !principal.isAdmin
  if (level === 'public' || level === 'viewer') return ALLOW_ALL
  if (level === 'protected' && !personSession) return ALLOW_ALL
  if (level === 'protected') {
    // A person reaches a protected action only through the feature it declares.
    const items = grantItemsOf(capabilityScopesOf(principal.scopes))
    if (items !== null && feature !== undefined && effectiveFeaturesOfItems(items).has(feature)) {
      return ALLOW_ALL
    }
  }
  if (holdsAdminScope(principal.scopes)) return ALLOW_ALL
  if (level === 'protected' && feature !== undefined) {
    return refuse(`custom action needs the '${feature}' feature, which this person does not have`)
  }
  return refuse('custom action requires admin')
}

/**
 * The ONE admin-scope test: does this scope set hold `'*'`? Private to this
 * file; a caller asks `authorize(…, { kind: 'admin-scope' })`
 * (guard `check-auth-single-verifier`).
 */
function holdsAdminScope(scopes: readonly CredentialScope[]): boolean {
  return scopes.includes(ADMIN_SCOPE)
}

/**
 * A subject that is nothing but a scope set, for the one question asked of a
 * scope set that belongs to no principal yet (a token being minted, the scopes
 * a caller holds). Its `isAdmin` is `false` because no target reads it for this
 * question; the `admin-scope` target reads `scopes` only.
 */
export function scopeSetSubject(scopes: readonly CredentialScope[]): AuthPrincipal {
  return { subjectId: 'scope-set', scopes, isAdmin: false, interactive: false }
}
