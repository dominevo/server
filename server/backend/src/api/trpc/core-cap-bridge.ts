/**
 * Core-capability mesh bridge.
 *
 * The hub's CORE routers — hand-written single-impl routers plus the
 * handful of service-backed cap routers — are mounted only as the hub's
 * tRPC `appRouter`. No addon registers a provider for them, so
 * `addon-service-factory` never publishes a Moleculer service exposing
 * their actions. A forked addon calling `ctx.api.<coreCap>.<method>`
 * therefore falls through `localProviderLink` into `brokerTransportLink`,
 * whose load-balanced discovery wait has no deadline — the call hangs
 * forever (this was the `export-alexa` `redetectHubUrl` hang).
 *
 * `buildCoreCapService` walks the appRouter, picks the core namespaces and the
 * few single procedures bridged by path (`BRIDGED_CORE_PATHS`), and wraps each query/mutation as a `$core-caps.<kebab-cap>.<method>`
 * Moleculer action invoked through a trusted-mesh tRPC caller. With the
 * service mounted on the hub node, `brokerTransportLink` resolves and
 * routes the call exactly like any addon-provided cap.
 */

import {
  collectionRefusal,
  type CoreCapAction,
  type CoreCapCallOrigin,
  createCoreCapService,
  HUB_CAP_FWD_SERVICE,
  type DeviceScopeLookup,
  type ForwardedCall,
  type ForwardOrigin,
  RefusalLog,
  tablesNamedBy,
} from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { Errors, type ServiceSchema } from 'moleculer'
import {
  isRefusedToAgents,
  SIGN_IN_REFUSAL_REASON,
} from '../../core/moleculer/agent-sign-in-grant.js'
import { ForwardObservations } from './forward-observations.js'
import {
  FORWARD_REFUSED_PATHS,
  isNotificationUpdate,
  isNotificationUpdatePath,
  isOwnAddonRestart,
  NOT_A_NOTIFICATION_UPDATE_REASON,
  NOT_ITS_OWN_ADDON_REASON,
  NOTIFICATION_UPDATE_ADDON,
  OPERATOR_METHOD_REASON,
  OWN_ADDON_RESTART_PATH,
} from './forward-refused-paths.js'
import {
  authorizeRemoteUpdatePackage,
  type RemoteUpdateGrantDeps,
  remoteUpdateWouldBeAllowed,
} from './remote-addon-update-grant.js'
import type { HttpRequestCensus } from './http-request-census.js'
import { getHttpRequestCensus } from './http-request-census.singleton.js'
import { HUB_SERVICE_CAP_NAMES, capNameToNamespace } from './server-provided-caps.js'
import { createMeshTrpcContext } from './trpc.context.js'
import { createCallerFactory } from './trpc.middleware.js'
import type { AppRouter } from './trpc.router.js'

/**
 * appRouter namespaces that back the CORE API surface and must be
 * reachable cross-process: every server-provided hub-service cap
 * (`HUB_SERVICE_CAP_NAMES`, the single source shared with
 * `buildServerProviders`) plus the hand-written core routers from
 * `trpc.router.ts`, minus the deliberate exclusions below.
 *
 * Excluded on purpose:
 *  - `auth` — issuing service / scoped tokens over the trusted mesh
 *    would let any forked addon mint admin credentials. Addons must
 *    not perform authentication operations; the namespace stays hub-local.
 *    Its one read an addon needs is bridged by path: {@link BRIDGED_CORE_PATHS}.
 *  - `repl` — `repl.execute` runs code in the hub process (`vm` is no
 *    boundary). The admin UI's REPL reaches it over HTTP tRPC as an admin
 *    session; nothing calls it over the mesh, and a mesh caller must never
 *    be able to (D802, security plan §1).
 *  - `live`, `systemEvents` — listed in `NEVER_BRIDGED_CAPS`
 *    (`trpc-links.ts`). They are hub-only push streams, not
 *    request/reply, and the worker side fast-fails on them by design.
 */
const CORE_NAMESPACES: ReadonlySet<string> = new Set<string>([
  // Service-backed cap routers (no addon provider) — derived, never copied.
  ...HUB_SERVICE_CAP_NAMES.map(capNameToNamespace),
  // Hand-written single-impl core routers.
  'capabilities',
  'notifications',
  'logs',
  'hwaccel',
  'streamProbe',
  'eventBusProxy',
  'addonSettingsRaw',
])

/**
 * Single procedures bridged out of a namespace that is NOT in {@link CORE_NAMESPACES} (D1247).
 *
 * `auth.usersWhoSeeDevice` answers "which of these users may see this device" and nothing else: it
 * mints nothing, writes nothing and returns only ids the caller already sent. The notification
 * centre, the review pages and the personal devices decide who may be told about a camera with it.
 *
 * Every other procedure of such a namespace stays unreachable, a new one included. Another node
 * may not call these paths either, directly or through `$hub-cap-fwd`
 * ({@link remoteForwardRefusal}). Add a path only for a read that is safe in the hands of ANY
 * addon: the caller is an admin principal, so the procedure's own tier protects nothing here.
 */
export const BRIDGED_CORE_PATHS: ReadonlySet<string> = new Set<string>(['auth.usersWhoSeeDevice'])

/** Namespaces that expose only the procedures named in {@link BRIDGED_CORE_PATHS}. */
const PATH_ONLY_NAMESPACES: ReadonlySet<string> = new Set(
  [...BRIDGED_CORE_PATHS].map((path) => path.slice(0, path.indexOf('.'))),
)

/**
 * Bridged namespaces another NODE may not call (D802) — only the hub's own
 * runners may. `logs` reads the hub's whole log store, `addonSettingsRaw` every
 * addon's raw config (tokens included). No addon calls either over the mesh
 * (they read their own settings through the settings door), so refusing them
 * to an agent costs nothing and takes them off the LAN.
 */
export const REMOTE_DENIED_NAMESPACES: ReadonlySet<string> = new Set<string>([
  'logs',
  'addonSettingsRaw',
])

/** Moleculer error `type` of a bridged call another node may not make. */
export const CORE_CAP_REMOTE_FORBIDDEN_TYPE = 'CORE_CAP_REMOTE_FORBIDDEN'

/**
 * Hub-core procedure paths another node may call after {@link REMOTE_DENIED_NAMESPACES}.
 * Seeded from armed transport census on the live hub (2026-10): remote agents
 * (`mesh:<agent>`) called none of these; hub runners used this surface only.
 */
export const REMOTE_PRIVILEGE_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  'addons.listCapabilityProviders',
  'nodes.topology',
  'integrations.getByAddonId',
  // An addon reads its own instance rows at boot to learn its on/off switches (D1066); an
  // agent-hosted addon does it too, and a refusal leaves every instance of it off.
  'integrations.listByAddon',
  'addons.list',
  'system.getLoggingSettings',
  'addons.setCapabilityProviderEnabled',
  'system.getSiteLocation',
])

/** The one path outside the allowlist a node may call, under {@link authorizeRemoteUpdatePackage}. */
export const REMOTE_UPDATE_PACKAGE_PATH = 'addons.updatePackage'

/**
 * When true, remote bridged calls outside {@link REMOTE_PRIVILEGE_ALLOWLIST} are
 * logged ({@link warnRemotePrivilege}) — still admin, not refused.
 */
export const REMOTE_PRIVILEGE_LOG_ONLY = false

/** Sink for {@link observeRemotePrivilege}; wired at hub boot. */
export type RemotePrivilegeLogSink = Pick<IScopedLogger, 'warn'>

let remotePrivilegeLogSink: RemotePrivilegeLogSink | null = null

/** Attach the warn sink used by {@link observeRemotePrivilege}. */
export function setRemotePrivilegeLogSink(sink: RemotePrivilegeLogSink | null): void {
  remotePrivilegeLogSink = sink
}

let remoteRefusals = new RefusalLog()
let privilegeRefusals = new RefusalLog()
let forwardObservations = new ForwardObservations()

/** Clears dedupe state and the sink — tests only. */
export function __resetRemotePrivilegeObservationForTests(): void {
  remoteRefusals = new RefusalLog()
  privilegeRefusals = new RefusalLog()
  forwardObservations = new ForwardObservations()
  remotePrivilegeLogSink = null
}

/** A path as a log line may carry it: another node wrote it, and it may be any length. */
function shownPath(path: string): string {
  return path.slice(0, 120)
}

/**
 * Which lines share a bound. `any-name`: the caller writes the method name. The other two are the
 * names this file knows, so no name a node makes up takes their place in the log: the
 * {@link FORWARD_REFUSED_PATHS}, and the calls with a condition of their own.
 */
type RefusalKind = 'any-name' | 'operator-path' | 'own-condition'

/**
 * One line per `(node, path)` in a window. The caller writes the method name, so the number of
 * distinct paths of a node is bounded too, and `heldBack` counts what was left out ({@link RefusalLog}).
 */
function warnRemotePrivilege(
  nodeId: string,
  path: string,
  describe: (shown: string) => string,
  named: Readonly<Record<string, string>> = {},
  kind: RefusalKind = 'any-name',
): void {
  const shown = shownPath(path)
  const heldBack = privilegeRefusals.take(`${kind} ${nodeId}`, shown)
  if (heldBack === null) return
  remotePrivilegeLogSink?.warn(describe(shown), {
    meta: { nodeId, path: shown, principal: `node:${nodeId}`, ...named, heldBack },
  })
}

/**
 * The warn of a `(nodeId, path)` while {@link REMOTE_PRIVILEGE_LOG_ONLY} is on.
 * Call only after {@link REMOTE_DENIED_NAMESPACES} has passed.
 */
export function observeRemotePrivilege(nodeId: string, path: string): void {
  if (!REMOTE_PRIVILEGE_LOG_ONLY) return
  warnRemotePrivilege(
    nodeId,
    path,
    (shown) => `mesh privilege: node:${nodeId} called ${shown} (log-only; still allowed)`,
  )
}

/**
 * The warn of a `(nodeId, path)` when enforcement refuses a path not on
 * {@link REMOTE_PRIVILEGE_ALLOWLIST}. Call immediately before throwing.
 */
export function observeRemotePrivilegeRefused(nodeId: string, path: string): void {
  warnRemotePrivilege(
    nodeId,
    path,
    (shown) => `mesh privilege: node:${nodeId} called ${shown} (refused; not on grant)`,
  )
}

/**
 * One warn per `(node, addon, path)` for a core call that arrived through `$hub-cap-fwd` and is not on
 * the grant list. It is a record, not a judgement (planning#1559), and has no switch in common with
 * {@link REMOTE_PRIVILEGE_LOG_ONLY}.
 */
function observeForwardedCall(from: ForwardOrigin, path: string): void {
  const addonId = from.addonId?.slice(0, 80) ?? 'not stated'
  const verdict = forwardObservations.note(from.nodeId, addonId, path)
  if (verdict === 'seen') return
  const meta = { nodeId: from.nodeId, principal: `node:${from.nodeId}` }
  if (verdict === 'full') {
    remotePrivilegeLogSink?.warn(
      `mesh forward: node:${from.nodeId} calls too many paths to list, no more are logged`,
      { meta },
    )
    return
  }
  remotePrivilegeLogSink?.warn(
    `mesh forward: node:${from.nodeId} called ${path} through the hub (recorded)`,
    { meta: { ...meta, path, addonId, addonBelieved: from.addonBelieved } },
  )
}

/**
 * camelCase → kebab-case. Mirrors `toKebab` in `trpc-links.ts` so the
 * action name matches what `brokerTransportLink` derives from `op.path`.
 */
function toKebab(name: string): string {
  return name.replace(/[A-Z]/g, (m, i: number) => (i > 0 ? '-' : '') + m.toLowerCase())
}

/**
 * Every hub-core cap NAME as it can arrive on the wire — both the appRouter
 * namespace (`streamProbe`) and its kebab form (`stream-probe`, the cap
 * definition `name`). {@link isCoreServiceCall} checks membership.
 */
const CORE_CAP_NAMES: ReadonlySet<string> = new Set<string>([
  ...CORE_NAMESPACES,
  ...[...CORE_NAMESPACES].map(toKebab),
])

/** The appRouter path a cap call names, whichever form the cap name arrived in. */
function corePathOf(capName: string, method: string): string {
  return `${capNameToNamespace(capName)}.${method}`
}

/**
 * True when `$core-caps` serves this call: a hub-core cap (the hand-written core
 * routers and the server-provided caps, NOT any addon provider) or one of the
 * {@link BRIDGED_CORE_PATHS}. The `onUnownedCall` handler uses this as the
 * discriminant for its broker fallback: a resolver miss on a core call is
 * legitimately routed via the broker; a miss on anything else means an addon
 * provider is not registered yet. Derived from the sets the bridge itself is
 * built from — a new addon cap is covered with zero changes here.
 */
export function isCoreServiceCall(capName: string, method: string): boolean {
  return CORE_CAP_NAMES.has(capName) || BRIDGED_CORE_PATHS.has(corePathOf(capName, method))
}

/**
 * Why a call into a namespace bridged by path only can never be served, or `null` when the bridge
 * has no opinion. No provider will ever register for it, so the caller is told at once instead of
 * after the provider-not-registered-yet retry.
 */
export function coreCallRefusal(capName: string, method: string): string | null {
  if (!PATH_ONLY_NAMESPACES.has(capNameToNamespace(capName))) return null
  const path = corePathOf(capName, method)
  return BRIDGED_CORE_PATHS.has(path)
    ? null
    : `"${path}" is not callable from an addon (the hub bridges only ${[...BRIDGED_CORE_PATHS].join(', ')})`
}

/** The two doors to the settings store: the public one, and the engine behind it. */
const SETTINGS_STORE_NAMESPACES: ReadonlySet<string> = new Set([
  capNameToNamespace('settings-store'),
  capNameToNamespace('data-store-provider'),
])

/**
 * The refusal of a settings-store call that names a table of the engine, or `null`. The engine
 * refuses the name for everybody (`reserved-collections.ts`); it is asked here too because here the
 * sending node is known, for the log and for the typed answer.
 */
function reservedCollectionRefusal(
  sender: string,
  path: string,
  call: ForwardedCall,
): Error | null {
  if (!SETTINGS_STORE_NAMESPACES.has(capNameToNamespace(call.capName))) return null
  const table = tablesNamedBy(call.args).find((name) => collectionRefusal(name) !== null)
  if (table === undefined) return null
  const reason = collectionRefusal(table)
  const held = remoteRefusals.take(sender, `${shownPath(path)} ${table.slice(0, 80)}`)
  if (held !== null) {
    remotePrivilegeLogSink?.warn('another node named a table of the storage engine: refused', {
      meta: {
        nodeId: sender,
        path: shownPath(path),
        addonId: (call.claimedCaller ?? 'not stated').slice(0, 80),
        collection: table.slice(0, 80),
        reason,
        heldBack: held,
      },
    })
  }
  return new Errors.MoleculerClientError(
    `"${path}" does not serve this collection (caller "${sender}")`,
    403,
    CORE_CAP_REMOTE_FORBIDDEN_TYPE,
    { reason, nodeId: sender },
  )
}

/**
 * The refusal of a call another node made to a hub capability, or `null`: a
 * {@link BRIDGED_CORE_PATHS} read, a namespace of {@link REMOTE_DENIED_NAMESPACES}, a path of
 * {@link FORWARD_REFUSED_PATHS}, or a method of a sign-in capability that node was not granted
 * ({@link isRefusedToAgents}). Asked at both ways in: `$hub-cap-fwd`, and the service of an addon in
 * the hub process.
 *
 * The forward re-issues the call from the hub's own broker, so by the time it reaches
 * `$core-caps` its origin reads as the hub and the per-node check there cannot see the agent.
 */
export function remoteForwardRefusal(
  capName: string,
  method: string,
  senderNodeId: string | null,
  call: ForwardedCall,
): Error | null {
  const path = corePathOf(capName, method)
  const sender = senderNodeId ?? 'unknown'
  const operatorPath = FORWARD_REFUSED_PATHS.has(path)
  if (operatorPath || REMOTE_DENIED_NAMESPACES.has(capNameToNamespace(capName))) {
    return forwardedPathRefusal(
      sender,
      path,
      OPERATOR_METHOD_REASON,
      'an operator method',
      operatorPath ? 'operator-path' : 'any-name',
    )
  }
  const signIn = isRefusedToAgents(capName, method)
  if (!signIn && !BRIDGED_CORE_PATHS.has(path)) {
    return reservedCollectionRefusal(sender, path, call)
  }
  if (signIn) {
    warnRemotePrivilege(
      sender,
      path,
      (shown) => `mesh privilege: node:${sender} called ${shown} (refused; sign-in capability)`,
      {
        capability: capName.slice(0, 80),
        method: method.slice(0, 80),
        reason: SIGN_IN_REFUSAL_REASON,
      },
    )
  } else {
    observeRemotePrivilegeRefused(sender, path)
  }
  return new Errors.MoleculerClientError(
    `"${path}" is not callable from another node (caller "${sender}")`,
    403,
    CORE_CAP_REMOTE_FORBIDDEN_TYPE,
    signIn
      ? { reason: SIGN_IN_REFUSAL_REASON, nodeId: sender, capability: capName, method }
      : undefined,
  )
}

/** The warn and the typed error, for a core path the forward does not carry. */
function forwardedPathRefusal(
  sender: string,
  path: string,
  reason: string,
  why: string,
  kind: RefusalKind,
): Error {
  warnRemotePrivilege(
    sender,
    path,
    (shown) => `mesh privilege: node:${sender} called ${shown} (refused; ${why})`,
    { reason },
    kind,
  )
  return new Errors.MoleculerClientError(
    `"${path}" is not callable from another node (caller "${sender}")`,
    403,
    CORE_CAP_REMOTE_FORBIDDEN_TYPE,
    { reason, nodeId: sender },
  )
}

/**
 * The refusal of an {@link OWN_ADDON_RESTART_PATH} another node asked for, or `null`: an addon
 * restarts itself and no other. `speaksFor` says whether the caller is that addon, or the runner it
 * lives in, and the hub believes it of that node.
 */
export function remoteRestartRefusal(
  senderNodeId: string | null,
  call: ForwardedCall,
  speaksFor: (addonId: string) => boolean,
): Error | null {
  const path = corePathOf(call.capName, call.method)
  if (path !== OWN_ADDON_RESTART_PATH) return null
  const sender = senderNodeId ?? 'unknown'
  if (isOwnAddonRestart(call.args, sender, speaksFor)) return null
  return forwardedPathRefusal(
    sender,
    path,
    NOT_ITS_OWN_ADDON_REASON,
    'not its own addon',
    'own-condition',
  )
}

/**
 * The refusal of an update another node asked for, or `null`: it is carried for the button of a
 * notification, which names what to update and where and never which version. `speaksFor` as in
 * {@link remoteRestartRefusal}.
 */
export function remoteUpdateRefusal(
  senderNodeId: string | null,
  call: ForwardedCall,
  speaksFor: (addonId: string) => boolean,
): Error | null {
  const path = corePathOf(call.capName, call.method)
  if (!isNotificationUpdatePath(path)) return null
  if (isNotificationUpdate(path, call.args) && speaksFor(NOTIFICATION_UPDATE_ADDON)) return null
  return forwardedPathRefusal(
    senderNodeId ?? 'unknown',
    path,
    NOT_A_NOTIFICATION_UPDATE_REASON,
    'not the update of a notification',
    'own-condition',
  )
}

/** `reason` of a call that needs its caller stated. */
const CALLER_NOT_STATED_REASON = 'caller-not-stated'

/**
 * The methods whose provider reads a missing addon stamp as the OPERATOR. In the hub's own process
 * that is who calls without one; from another node it is nobody. A method that starts to read the
 * stamp this way belongs here.
 *  - `integrations.adoptInstanceRows`: an addon states rows of its own instances only.
 *  - `device-manager.persistConfig`: an operator's write is stored as sent, secrets included.
 */
const UNSTAMPED_IS_THE_OPERATOR: ReadonlySet<string> = new Set([
  'integrations.adoptInstanceRows',
  'deviceManager.persistConfig',
])

/**
 * The refusal of a call another node made with no stamp the hub believes, or `null`. Asked at the
 * same two ways in as {@link remoteForwardRefusal}, once the stamp has been judged.
 */
export function remoteUnstampedRefusal(
  capName: string,
  method: string,
  senderNodeId: string | null,
): Error | null {
  const path = corePathOf(capName, method)
  if (!UNSTAMPED_IS_THE_OPERATOR.has(path)) return null
  const sender = senderNodeId ?? 'unknown'
  warnRemotePrivilege(
    sender,
    path,
    (shown) => `mesh privilege: node:${sender} called ${shown} (refused; no addon stated)`,
    { reason: CALLER_NOT_STATED_REASON },
  )
  return new Errors.MoleculerClientError(
    `"${path}" from another node needs the addon that calls it (caller "${sender}")`,
    403,
    CORE_CAP_REMOTE_FORBIDDEN_TYPE,
    { reason: CALLER_NOT_STATED_REASON, nodeId: sender },
  )
}

/** `data.reason` of the refusal of an addon's `settings.*` / `custom.*` action. */
export const ADDON_DOOR_REASON = 'addon-door-is-hub-only'

/**
 * The refusal of another node's call to `settings.*` or `custom.*` of an addon in the hub process,
 * or `null`. Those actions reach the addon itself, past the capability and every rule asked on it
 * (`settings.updateDeviceSettings` writes a device's store). The hub calls them on the agents; no
 * agent calls them on the hub.
 */
export function remoteAddonDoorRefusal(
  serviceName: string,
  action: string,
  senderNodeId: string | null,
): Error | null {
  if (!action.startsWith('settings.') && !action.startsWith('custom.')) return null
  const sender = senderNodeId ?? 'unknown'
  const path = `${serviceName}.${action}`
  warnRemotePrivilege(
    sender,
    path,
    (shown) => `mesh privilege: node:${sender} called ${shown} (refused; the hub's own addon)`,
    { reason: ADDON_DOOR_REASON },
  )
  return new Errors.MoleculerClientError(
    `"${path}" is not callable from another node (caller "${sender}")`,
    403,
    CORE_CAP_REMOTE_FORBIDDEN_TYPE,
    { reason: ADDON_DOOR_REASON, nodeId: sender },
  )
}

/** A tRPC procedure node — distinguished from a router by `_def.procedure`. */
interface ProcedureNode {
  readonly _def: { readonly procedure?: unknown; readonly type?: unknown }
}

function isProcedureNode(value: unknown): value is ProcedureNode {
  // A built tRPC procedure is a callable object — `_def.procedures`
  // stores the procedure function directly, not a wrapper object.
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false
  const def: unknown = (value as { _def?: unknown })._def
  return (
    def !== null && typeof def === 'object' && (def as { procedure?: unknown }).procedure === true
  )
}

interface DiscoveredProcedure {
  readonly path: string
  readonly type: string
}

/**
 * Recursively flatten a tRPC router record to dotted procedure paths.
 * Robust to both layouts tRPC v11 may use for `_def.procedures`: a
 * nested record of sub-routers, or a flat record already keyed by
 * dotted path (a flat key simply yields its key verbatim).
 */
function collectProcedures(
  record: Readonly<Record<string, unknown>>,
  prefix: string,
  out: DiscoveredProcedure[],
): void {
  for (const [key, value] of Object.entries(record)) {
    const path = prefix.length > 0 ? `${prefix}.${key}` : key
    if (isProcedureNode(value)) {
      const type = value._def.type
      out.push({ path, type: typeof type === 'string' ? type : 'query' })
    } else if (value !== null && typeof value === 'object') {
      collectProcedures(value as Readonly<Record<string, unknown>>, path, out)
    }
  }
}

type ProcedureInvoker = (input: unknown) => Promise<unknown>

/**
 * The MESH plane of the transport census.
 *
 * A `$core-caps` action is a `createCaller` invocation: it touches no socket,
 * builds no request, and was therefore invisible to any transport instrument by
 * construction. This is the whole in-process plane — `createDirectCaller`
 * exists in `addon-api-factory.ts` but no production call site builds one, so
 * wrapping here counts every mesh entry into the hub router.
 *
 * Disarmed it is one boolean read: `observe` returns before it looks at
 * anything, and the `principal` string is built INSIDE the guard.
 */
function countMeshCall(
  census: HttpRequestCensus,
  path: string,
  origin: CoreCapCallOrigin,
  forwarded: ForwardOrigin | null,
): void {
  if (!census.armed) return
  census.observe({
    plane: 'mesh',
    kind: 'call',
    procedures: [path],
    // A mesh call has no socket and no user-agent. Both render as the named
    // unknown rather than as a blank, which would read as a logging defect.
    userAgent: null,
    ip: null,
    principal: forwarded === null ? describeMeshOrigin(origin) : describeForward(forwarded),
  })
}

/**
 * `mesh:<node> via <action>` — the closest thing an in-process call has to a
 * principal. Never a token: there is none, the mesh context is trusted by
 * construction (`createMeshTrpcContext`).
 */
export function describeMeshOrigin(origin: CoreCapCallOrigin): string {
  const node = origin.nodeId ?? 'unknown'
  return origin.caller === null ? `mesh:${node}` : `mesh:${node} via ${origin.caller}`
}

/** `node:<id> via $hub-cap-fwd <addon>`: a call the hub re-issued counts for the node that sent it. */
function describeForward({ nodeId, addonId }: ForwardOrigin): string {
  const addon = addonId === null ? '' : ` ${addonId.slice(0, 80)}`
  return `node:${nodeId} via ${HUB_CAP_FWD_SERVICE}${addon}`
}

/**
 * Navigate the decorated caller record (a recursive proxy) to the
 * procedure function at `path`. Every node on the proxy is callable,
 * so navigation uses `Reflect.get` across both objects and functions.
 */
function resolveInvoker(caller: unknown, path: string): ProcedureInvoker | null {
  let node: unknown = caller
  for (const segment of path.split('.')) {
    if (node === null || (typeof node !== 'object' && typeof node !== 'function')) return null
    // Documented boundary: `node` is an object or function past the
    // guard above; `Reflect.get` is typed for `object` targets.
    node = Reflect.get(node as object, segment)
  }
  return typeof node === 'function' ? (node as ProcedureInvoker) : null
}

/** Options of {@link buildCoreCapService}. */
export interface CoreCapServiceBuildOptions {
  /**
   * The device facts a grant is judged against (parent camera, area, owner) — the same mirror an
   * HTTP request gets. Required: without it `auth.usersWhoSeeDevice` still answers, and wrongly
   * (an accessory, an area grant and an owned device are all misjudged).
   */
  readonly deviceScopeLookup: DeviceScopeLookup
  /**
   * The hub's own Moleculer node id. A call whose origin is another node runs
   * under the principal `node:<id>` and may not reach
   * {@link REMOTE_DENIED_NAMESPACES} or paths outside
   * {@link REMOTE_PRIVILEGE_ALLOWLIST}. Omitted → every origin is treated as the
   * hub's own (single-node test brokers).
   */
  readonly ownNodeId?: string
  /**
   * The scoped grant for `addons.updatePackage` (D842). Present → a node may call
   * that one path, on its own node and to the hub's recorded version only;
   * absent → the path stays refused like any other outside the allowlist.
   */
  readonly remoteUpdateGrant?: RemoteUpdateGrantDeps
}

/**
 * Build the `$core-caps` Moleculer service schema from the hub
 * appRouter. Query + mutation procedures in {@link CORE_NAMESPACES}, plus the
 * {@link BRIDGED_CORE_PATHS}, are exposed; subscriptions are skipped (the broker transport is
 * request/reply only).
 *
 * Each call runs under a principal naming its origin (D802): `mesh` for the
 * hub's own runners, `node:<nodeId>` for another node, whether it called here or
 * through `$hub-cap-fwd`.
 */
export function buildCoreCapService(
  appRouter: AppRouter,
  census: HttpRequestCensus = getHttpRequestCensus(),
  options?: CoreCapServiceBuildOptions,
): ServiceSchema {
  const callerFactory = createCallerFactory(appRouter)
  const callers = new Map<string, unknown>()
  const callerFor = (principal: string): unknown => {
    let caller = callers.get(principal)
    if (caller === undefined) {
      caller = callerFactory(createMeshTrpcContext(principal, options?.deviceScopeLookup))
      callers.set(principal, caller)
    }
    return caller
  }

  const discovered: DiscoveredProcedure[] = []
  collectProcedures(appRouter._def.procedures, '', discovered)

  const actions: CoreCapAction[] = []
  for (const { path, type } of discovered) {
    const dot = path.indexOf('.')
    if (dot < 0) continue
    const namespace = path.slice(0, dot)
    if (!CORE_NAMESPACES.has(namespace) && !BRIDGED_CORE_PATHS.has(path)) continue
    if (type === 'subscription') continue
    if (resolveInvoker(callerFor('mesh'), path) === null) continue

    const method = path.slice(dot + 1)
    actions.push({
      actionName: `${toKebab(namespace)}.${method}`,
      invoke: async (input, origin) => {
        const remoteNode = remoteOrigin(origin, options?.ownNodeId)
        const forwarded = forwardedOrigin(origin, options?.ownNodeId)
        countMeshCall(census, path, origin, forwarded)
        if (
          forwarded !== null &&
          directCallRefused(path, forwarded.nodeId, input, options?.remoteUpdateGrant)
        ) {
          observeForwardedCall(forwarded, path)
        }
        if (remoteNode !== null && REMOTE_DENIED_NAMESPACES.has(namespace)) {
          throw new Errors.MoleculerClientError(
            `"${path}" is not callable from another node (caller "${remoteNode}")`,
            403,
            CORE_CAP_REMOTE_FORBIDDEN_TYPE,
          )
        }
        if (remoteNode !== null) {
          if (REMOTE_PRIVILEGE_LOG_ONLY) {
            observeRemotePrivilege(remoteNode, path)
          } else if (path === REMOTE_UPDATE_PACKAGE_PATH && options?.remoteUpdateGrant) {
            const decision = await authorizeRemoteUpdatePackage(
              remoteNode,
              input,
              options.remoteUpdateGrant,
            )
            if (!decision.allowed) {
              throw new Errors.MoleculerClientError(
                `"${path}" refused for caller "${remoteNode}": ${decision.reason ?? 'not permitted'}`,
                403,
                CORE_CAP_REMOTE_FORBIDDEN_TYPE,
              )
            }
          } else if (!REMOTE_PRIVILEGE_ALLOWLIST.has(path)) {
            observeRemotePrivilegeRefused(remoteNode, path)
            throw new Errors.MoleculerClientError(
              `"${path}" is not on the remote privilege grant (caller "${remoteNode}")`,
              403,
              CORE_CAP_REMOTE_FORBIDDEN_TYPE,
            )
          }
        }
        const callingNode = remoteNode ?? forwarded?.nodeId ?? null
        const invoke = resolveInvoker(
          callerFor(callingNode === null ? 'mesh' : `node:${callingNode}`),
          path,
        )
        if (invoke === null) throw new Error(`$core-caps: "${path}" is not invocable`)
        return invoke(input)
      },
    })
  }

  return createCoreCapService({ actions })
}

/** The calling node when it is not the hub itself; `null` for the hub's own calls. */
function remoteOrigin(origin: CoreCapCallOrigin, ownNodeId: string | undefined): string | null {
  if (ownNodeId === undefined || origin.nodeId === null) return null
  return origin.nodeId === ownNodeId ? null : origin.nodeId
}

/**
 * The node behind a call the hub re-issued for it, or `null`. What the request says is the hub's own
 * word only when the hub is the immediate caller; another node's request may say anything.
 */
function forwardedOrigin(
  origin: CoreCapCallOrigin,
  ownNodeId: string | undefined,
): ForwardOrigin | null {
  if (ownNodeId === undefined || origin.nodeId !== ownNodeId) return null
  const from = origin.forwardedFrom
  if (from === undefined || from.nodeId === ownNodeId) return null
  return from.nodeId.startsWith(`${ownNodeId}/`) ? null : from
}

/** Would `nodeId` be refused this call if it made it on `$core-caps` directly? Writes nothing. */
function directCallRefused(
  path: string,
  nodeId: string,
  input: unknown,
  grant: RemoteUpdateGrantDeps | undefined,
): boolean {
  if (path === REMOTE_UPDATE_PACKAGE_PATH && grant !== undefined) {
    return !remoteUpdateWouldBeAllowed(nodeId, input, grant)
  }
  return !REMOTE_PRIVILEGE_ALLOWLIST.has(path)
}
