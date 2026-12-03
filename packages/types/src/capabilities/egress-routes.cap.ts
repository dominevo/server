import { z } from 'zod'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/**
 * `egress-routes` — outbound routes (a VPN tunnel, an upstream proxy, the node's own line) as a
 * platform capability (planning#858).
 *
 * Provided by `local-network`. Node-hosted, the platform-probe way: `mode: 'singleton'` and a
 * transport pin, never `'per-node'`. The provider on EVERY node runs only the routes whose
 * `nodeId` is that node. The CONFIG methods (`listRoutes`, `upsertRoute`, `deleteRoute`,
 * `resolveNordPreset`, `importRoute`) are called without a pin, so the hub answers; the RUNTIME
 * methods (`getRuntime`, `listRuntimes`, `testRoute`, `restartRoute`, `acquire`) are called with
 * `nodePin(<the route's node>)`.
 *
 * A route is reached through a loopback FRONT on its own node. The front is the fail-closed point:
 * it refuses a connection unless the route is `ready` and its verdict allows traffic. There is no
 * cross-node relay: `acquire` on another node answers `wrong-node`. The front keeps its port for
 * the life of the route's controller (an edit or `restartRoute` does not move it). A VPN route
 * forwards only while `ready` AND a leak verdict was proven for the CURRENT tunnel instance (a
 * tunnel that bounces drops back to `unknown`); a `proxy` route forwards on verdict `unknown` by
 * design, since its front only dials the configured proxy and nothing can leave on the node's own line.
 *
 * Secrets (a WireGuard private key, an upstream proxy password) are write-only here: they go in
 * through `upsertRoute.secrets`, live in the keychain behind the record, and come back only as
 * `secretsSet` booleans.
 */

export const EGRESS_ROUTE_KINDS = ['vpn-wireguard', 'proxy', 'home', 'direct'] as const
export const EgressRouteKindSchema = z.enum(EGRESS_ROUTE_KINDS)
export type EgressRouteKind = z.infer<typeof EgressRouteKindSchema>

export const NordTargetSchema = z.object({
  country: z.string().optional(),
  server: z.string().optional(),
})
export type NordTarget = z.infer<typeof NordTargetSchema>

export const WireguardRouteConfigSchema = z.object({
  address: z.string(),
  publicKey: z.string(),
  endpoint: z.string(),
  dns: z.string(),
  mtu: z.number().int(),
  nord: NordTargetSchema.optional(),
})
export type WireguardRouteConfig = z.infer<typeof WireguardRouteConfigSchema>

export const ProxyRouteConfigSchema = z.object({
  scheme: z.enum(['socks5', 'http']),
  host: z.string(),
  port: z.number().int(),
  username: z.string().optional(),
})
export type ProxyRouteConfig = z.infer<typeof ProxyRouteConfigSchema>

const EmptyConfigSchema = z.object({})

const RouteIdentityShape = {
  name: z.string().min(1),
  nodeId: z.string().min(1),
  purposesNote: z.string().optional(),
}

/** The kind and its non-secret configuration; the union the editor and the store both use. */
export const RouteKindConfigSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('vpn-wireguard'), config: WireguardRouteConfigSchema }),
  z.object({ kind: z.literal('proxy'), config: ProxyRouteConfigSchema }),
  z.object({ kind: z.literal('home'), config: EmptyConfigSchema }),
  z.object({ kind: z.literal('direct'), config: EmptyConfigSchema }),
])
export type RouteKindConfig = z.infer<typeof RouteKindConfigSchema>

/** Secrets of a route: a value sets or replaces it, `null` clears it, absence keeps it. */
export const RouteSecretsInputSchema = z.object({
  privateKey: z.string().min(1).nullable().optional(),
  password: z.string().min(1).nullable().optional(),
})
export type RouteSecretsInput = z.infer<typeof RouteSecretsInputSchema>

export const RouteSchema = z.intersection(
  z.object({
    id: z.string(),
    ...RouteIdentityShape,
    createdAt: z.number(),
    updatedAt: z.number(),
  }),
  RouteKindConfigSchema,
)
export type Route = z.infer<typeof RouteSchema>

export const RouteInputSchema = z.intersection(
  z.object({
    /** Absent creates a route with a new id. */
    id: z.string().min(1).optional(),
    ...RouteIdentityShape,
    secrets: RouteSecretsInputSchema.optional(),
  }),
  RouteKindConfigSchema,
)
export type RouteInput = z.infer<typeof RouteInputSchema>

export const ROUTE_STATES = ['unknown', 'starting', 'ready', 'down', 'failed'] as const
export const RouteStateSchema = z.enum(ROUTE_STATES)
export type RouteState = z.infer<typeof RouteStateSchema>

export const ROUTE_VERDICTS = ['ok', 'leak', 'home', 'unknown'] as const
export const RouteVerdictSchema = z.enum(ROUTE_VERDICTS)
export type RouteVerdict = z.infer<typeof RouteVerdictSchema>

export const RouteRuntimeSchema = z.object({
  state: RouteStateSchema,
  verdict: RouteVerdictSchema,
  /** `null` when the lookup failed: never a stale value. */
  exitIp: z.string().nullable(),
  directIp: z.string().nullable(),
  reason: z.string().nullable(),
  since: z.number(),
  lastCheckedAt: z.number().nullable(),
  /** The loopback port of the route's front; `null` until it listens. */
  frontPort: z.number().int().nullable(),
  /** Changes when the node's runner restarts: consumers re-acquire after a refusal. */
  epoch: z.number(),
})
export type RouteRuntime = z.infer<typeof RouteRuntimeSchema>

export const RouteUserSchema = z.object({
  addonId: z.string(),
  purpose: z.string(),
  at: z.number(),
})
export type RouteUser = z.infer<typeof RouteUserSchema>

/** A route as the operator sees it: no secrets, and the runtime of its node (`null` = node unanswered). */
export const RouteViewSchema = z.intersection(
  RouteSchema,
  z.object({
    secretsSet: z.object({ privateKey: z.boolean(), password: z.boolean() }),
    runtime: RouteRuntimeSchema.nullable(),
    /** Addons that acquired the route lately, and why (`purpose`). */
    usedBy: z.array(RouteUserSchema),
  }),
)
export type RouteView = z.infer<typeof RouteViewSchema>

export const ACQUIRE_REFUSALS = [
  'unknown-route',
  'wrong-node',
  'not-ready',
  'leak',
  'failed',
] as const
export const AcquireRefusalSchema = z.enum(ACQUIRE_REFUSALS)
export type AcquireRefusal = z.infer<typeof AcquireRefusalSchema>

export const AcquireResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    socks5Url: z.string(),
    httpUrl: z.string(),
    routeId: z.string(),
    epoch: z.number(),
  }),
  z.object({ ok: z.literal(false), reason: AcquireRefusalSchema, detail: z.string() }),
])
export type AcquireResult = z.infer<typeof AcquireResultSchema>

export const NordPresetSchema = z.object({
  hostname: z.string(),
  endpoint: z.string(),
  publicKey: z.string(),
})
export type NordPreset = z.infer<typeof NordPresetSchema>

const RouteRef = z.object({ routeId: z.string().min(1) })

export const egressRoutesCapability = {
  name: 'egress-routes',
  scope: 'system',
  // Node-hosted (platform-probe convention): singleton + a transport pin to the route's node.
  mode: 'singleton',
  methods: {
    /** Every route with its runtime, gathered per node. A node that did not answer gives `runtime: null`. */
    listRoutes: method(z.object({}), z.array(RouteViewSchema), { auth: 'admin' }),
    /** Create or change a route. Secrets go through `secrets` (write-only). */
    upsertRoute: method(RouteInputSchema, z.object({ id: z.string() }), {
      kind: 'mutation',
      auth: 'admin',
    }),
    deleteRoute: method(z.object({ id: z.string().min(1) }), z.object({ ok: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Resolve a NordVPN country or server to an endpoint and a public key (the editor's helper). */
    resolveNordPreset: method(NordTargetSchema, NordPresetSchema, { auth: 'admin' }),
    /** The runtime of one route on THIS node; `null` when the route is not run here. */
    getRuntime: method(RouteRef, RouteRuntimeSchema.nullable(), { auth: 'admin' }),
    /** The runtime of every route run on THIS node. */
    listRuntimes: method(
      z.object({}),
      z.object({
        nodeId: z.string(),
        runtimes: z.array(
          z.object({
            routeId: z.string(),
            runtime: RouteRuntimeSchema,
            usedBy: z.array(RouteUserSchema),
          }),
        ),
      }),
      { auth: 'admin' },
    ),
    /** Make THIS node re-read the stored routes and start, restart or stop what changed. */
    refreshRoutes: method(z.object({}), z.object({ running: z.number().int() }), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Check the route now: a connection test plus a leak check. `null` when the route is not run here. */
    testRoute: method(RouteRef, RouteRuntimeSchema.nullable(), { kind: 'mutation', auth: 'admin' }),
    /** Clear a `failed` route and start it again. `null` when the route is not run here. */
    restartRoute: method(RouteRef, RouteRuntimeSchema.nullable(), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Ask for the local proxy of a route. Call it pinned to YOUR node: the route must run there
     * (`wrong-node` otherwise: there is no relay). The caller addon is stamped by the transport.
     */
    acquire: method(
      z.object({ routeId: z.string().min(1), purpose: z.string().min(1) }),
      AcquireResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Idempotent by `externalKey`: a second call with the same key changes nothing and answers the
     * same id. Addon callers only (the transport stamp), used by a consumer's migration.
     */
    importRoute: method(
      z.object({ externalKey: z.string().min(1), route: RouteInputSchema }),
      z.object({ id: z.string(), created: z.boolean() }),
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.NETWORK },
} as const satisfies CapabilityDefinition

export type IEgressRoutesProvider = InferProvider<typeof egressRoutesCapability>
