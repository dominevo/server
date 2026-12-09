import type {
  AcquireResult,
  IEgressRoutesProvider,
  NordPreset,
  NordTarget,
  RouteInput,
  RouteRuntime,
  RouteView,
} from '@dominevo/types'
import { toNodeId } from '@dominevo/types'
import type { EgressLogger } from './egress-logger.js'
import { RouteController, type ControllerDeps } from './route-controller.js'
import { type RouteStore, type SkippedRoute, viewOf } from './route-store.js'
import { type JsonFetch, resolveNordTarget } from './nord-lookup.js'
import { assertValidProxyConfig } from './proxy-config.js'
import { assertValidWireguardConfig } from './wireproxy-config.js'

type NodeRuntimes = Awaited<ReturnType<IEgressRoutesProvider['listRuntimes']>>

/** How this node reaches the same cap on another node (node-pinned calls). */
export interface EgressPeers {
  listRuntimes(nodeId: string): Promise<NodeRuntimes>
  refresh(nodeId: string): Promise<void>
}

export interface EgressServiceDeps {
  readonly nodeId: string
  readonly store: RouteStore
  readonly peers: EgressPeers
  readonly logger: EgressLogger
  readonly controller: ControllerDeps
  readonly nordFetch?: JsonFetch
  /** Gap between two reconciles against the stored rows. Default one minute. */
  readonly reconcileIntervalMs?: number
}

const DEFAULT_RECONCILE_MS = 60_000

function callerOf(input: object): string {
  const stamped: unknown = Reflect.get(input, 'callerAddonId')
  return typeof stamped === 'string' && stamped.length > 0 ? stamped : 'unknown'
}

/**
 * A route runs on a NODE. A forked addon's caller id is its runner id (`<nodeId>/<addonId>`), which
 * no node answers to: the route would be stored as wrong-node forever. Store the node.
 */
function withNodeId(route: RouteInput): RouteInput {
  const nodeId = toNodeId(route.nodeId)
  return nodeId === route.nodeId ? route : { ...route, nodeId }
}

/**
 * The `egress-routes` provider of one node. Routes are rows of one record kind; a node runs the
 * rows that name it. The hub answers the config methods and pushes a `refreshRoutes` to the node a
 * saved route lives on; every node also reconciles on a timer, so a missed push heals.
 */
export class EgressRoutesService implements IEgressRoutesProvider {
  private readonly controllers = new Map<string, RouteController>()
  private timer: ReturnType<typeof setInterval> | undefined
  private queue: Promise<unknown> = Promise.resolve()
  private warnedSkipped = new Set<string>()

  constructor(private readonly deps: EgressServiceDeps) {}

  async start(): Promise<void> {
    await this.reconcile()
    const timer = setInterval(
      () => void this.reconcile(),
      this.deps.reconcileIntervalMs ?? DEFAULT_RECONCILE_MS,
    )
    timer.unref()
    this.timer = timer
  }

  async stop(): Promise<void> {
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    await this.queue.catch(() => undefined)
    const all = [...this.controllers.values()]
    this.controllers.clear()
    await Promise.all(all.map((c) => c.stop()))
  }

  /** Start, restart or stop what the stored rows say; a failed read changes nothing (D49). */
  reconcile(): Promise<number> {
    const run = this.queue.catch(() => undefined).then(() => this.reconcileNow())
    this.queue = run
    return run
  }

  private async reconcileNow(): Promise<number> {
    let stored
    let skipped: readonly SkippedRoute[]
    try {
      const listed = await this.deps.store.listDetailed()
      stored = listed.routes
      skipped = listed.skipped
    } catch (err: unknown) {
      this.deps.logger.warn(
        `egress routes: the stored routes could not be read, keeping what runs (${err instanceof Error ? err.message : String(err)})`,
      )
      return this.controllers.size
    }
    this.warnSkipped(skipped)
    const mine = new Map(
      stored.filter((s) => s.route.nodeId === this.deps.nodeId).map((s) => [s.route.id, s]),
    )
    for (const [id, controller] of [...this.controllers]) {
      if (!mine.has(id)) {
        this.controllers.delete(id)
        await controller.stop()
      }
    }
    for (const [id, row] of mine) {
      const running = this.controllers.get(id)
      if (running === undefined) {
        const created = new RouteController(row, this.deps.controller)
        this.controllers.set(id, created)
        await created.start().catch((err: unknown) => {
          this.deps.logger.error(
            `route "${row.route.name}" did not start: ${err instanceof Error ? err.message : String(err)}`,
          )
        })
      } else if (running.rev !== row.rev) {
        await running.restart(row).catch((err: unknown) => {
          this.deps.logger.error(
            `route "${row.route.name}" did not restart: ${err instanceof Error ? err.message : String(err)}`,
          )
        })
      }
    }
    return this.controllers.size
  }

  /** A stored row that stopped parsing is dropped and its controller stopped: say so once per cause. */
  private warnSkipped(skipped: readonly SkippedRoute[]): void {
    const now = new Set(skipped.map((s) => `${s.id}\u0000${s.reason}`))
    for (const entry of skipped) {
      const key = `${entry.id}\u0000${entry.reason}`
      if (this.warnedSkipped.has(key)) continue
      this.deps.logger.warn(
        `egress route ${entry.id} is not served: ${entry.reason}${this.controllers.has(entry.id) ? '; its running tunnel is stopped' : ''}`,
      )
    }
    this.warnedSkipped = now
  }

  private async push(nodeIds: readonly (string | undefined)[]): Promise<void> {
    const targets = [...new Set(nodeIds.filter((n): n is string => n !== undefined))]
    await Promise.all(
      targets.map(async (nodeId) => {
        if (nodeId === this.deps.nodeId) {
          await this.reconcile()
          return
        }
        try {
          await this.deps.peers.refresh(nodeId)
        } catch (err: unknown) {
          this.deps.logger.warn(
            `egress routes: node ${nodeId} was not told to refresh, it will catch up on its own (${err instanceof Error ? err.message : String(err)})`,
          )
        }
      }),
    )
  }

  async listRoutes(): Promise<RouteView[]> {
    const stored = await this.deps.store.list()
    const remote = new Map<string, Promise<NodeRuntimes | null>>()
    const runtimesOf = (nodeId: string): Promise<NodeRuntimes | null> => {
      const known = remote.get(nodeId)
      if (known !== undefined) return known
      const asked = this.deps.peers.listRuntimes(nodeId).catch(() => null)
      remote.set(nodeId, asked)
      return asked
    }
    return Promise.all(
      stored.map(async (row): Promise<RouteView> => {
        if (row.route.nodeId === this.deps.nodeId) {
          const controller = this.controllers.get(row.route.id)
          return viewOf(row, {
            runtime: controller?.getRuntime() ?? null,
            usedBy: controller?.usedBy() ?? [],
          })
        }
        // An unreachable node is unknown, never "down" (D315).
        const answer = await runtimesOf(row.route.nodeId)
        const hit = answer?.runtimes.find((r) => r.routeId === row.route.id)
        return viewOf(row, {
          runtime: hit?.runtime ?? null,
          usedBy: hit?.usedBy ?? [],
        })
      }),
    )
  }

  async upsertRoute(raw: RouteInput): Promise<{ id: string }> {
    const input = withNodeId(raw)
    if (input.kind === 'vpn-wireguard') assertValidWireguardConfig(input.config)
    if (input.kind === 'proxy') assertValidProxyConfig(input.config)
    const before = input.id === undefined ? null : await this.deps.store.get(input.id)
    const id = await this.deps.store.upsert(input)
    await this.push([before?.route.nodeId, input.nodeId])
    return { id }
  }

  async deleteRoute(input: { id: string }): Promise<{ ok: true }> {
    const before = await this.deps.store.get(input.id)
    await this.deps.store.delete(input.id)
    await this.push([before?.route.nodeId])
    return { ok: true }
  }

  resolveNordPreset(input: NordTarget): Promise<NordPreset> {
    return resolveNordTarget(input, this.deps.nordFetch)
  }

  async getRuntime(input: { routeId: string }): Promise<RouteRuntime | null> {
    return this.controllers.get(input.routeId)?.getRuntime() ?? null
  }

  async listRuntimes(): Promise<NodeRuntimes> {
    return {
      nodeId: this.deps.nodeId,
      runtimes: [...this.controllers.values()].map((c) => ({
        routeId: c.routeId,
        runtime: c.getRuntime(),
        usedBy: c.usedBy(),
      })),
    }
  }

  async refreshRoutes(): Promise<{ running: number }> {
    return { running: await this.reconcile() }
  }

  async testRoute(input: { routeId: string }): Promise<RouteRuntime | null> {
    const controller = this.controllers.get(input.routeId)
    if (controller === undefined) return null
    await controller.checkNow()
    return controller.getRuntime()
  }

  async restartRoute(input: { routeId: string }): Promise<RouteRuntime | null> {
    const controller = this.controllers.get(input.routeId)
    if (controller === undefined) return null
    const fresh = await this.deps.store.get(input.routeId)
    await controller.restart(fresh ?? undefined)
    return controller.getRuntime()
  }

  async acquire(input: { routeId: string; purpose: string }): Promise<AcquireResult> {
    const row = await this.deps.store.get(input.routeId)
    if (row === null)
      return {
        ok: false,
        reason: 'unknown-route',
        detail: `no route "${input.routeId}"`,
      }
    if (row.route.nodeId !== this.deps.nodeId) {
      return {
        ok: false,
        reason: 'wrong-node',
        detail: `route "${row.route.name}" runs on node ${row.route.nodeId}; there is no relay, ask from that node`,
      }
    }
    const controller = this.controllers.get(input.routeId)
    if (controller === undefined) {
      return {
        ok: false,
        reason: 'not-ready',
        detail: 'the route is not started on this node yet',
      }
    }
    return controller.acquire(input.purpose, callerOf(input))
  }

  async importRoute(input: {
    externalKey: string
    route: RouteInput
  }): Promise<{ id: string; created: boolean }> {
    const route = withNodeId(input.route)
    const existing = await this.deps.store.findByExternalKey(input.externalKey)
    if (existing !== null) return { id: existing, created: false }
    if (route.kind === 'vpn-wireguard') assertValidWireguardConfig(route.config)
    if (route.kind === 'proxy') assertValidProxyConfig(route.config)
    const id = await this.deps.store.upsert(route, {
      externalKey: input.externalKey,
    })
    await this.push([route.nodeId])
    return { id, created: true }
  }
}
