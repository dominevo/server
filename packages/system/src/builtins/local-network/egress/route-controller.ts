import type {
  AcquireResult,
  RouteRuntime,
  RouteState,
  RouteUser,
  RouteVerdict,
} from '@dominevo/types'
import type { EgressLogger } from './egress-logger.js'
import {
  agreedIp,
  DEFAULT_ECHO_URLS,
  evaluateLeak,
  type LookupReport,
  nextVerdict,
} from './leak-guard.js'
import { type FrontDecision, RouteFront } from './route-front.js'
import type { StoredRoute } from './route-store.js'
import {
  directUpstream,
  type FrontUpstream,
  httpConnectUpstream,
  socks5Upstream,
} from './upstreams.js'
import { assertValidWireguard, type WireguardMaterial } from './wireproxy-config.js'
import {
  type SupervisorOptions,
  type SupervisorState,
  WireproxySupervisor,
} from './wireproxy-supervisor.js'

/** The wireproxy executable of this node (fetched once, pinned). */
export interface WireproxyExecutable {
  readonly binaryPath: string
  /** Specs run a fake through node. */
  readonly binaryArgs?: readonly string[]
}

export interface ControllerDeps {
  readonly logger: EgressLogger
  /** Resolves the binary; throws a named refusal on an unsupported platform or a failed fetch. */
  readonly executable: () => Promise<WireproxyExecutable>
  readonly tmpRoot: string
  /** Changes when the node's runner restarts. */
  readonly epoch: number
  /** Gap between two leak checks. Default five minutes. */
  readonly checkIntervalMs?: number
  readonly echoUrls?: readonly [string, string]
  /** The address both echo services agree on through `upstream`, else `null`. */
  readonly lookup?: (
    upstream: FrontUpstream,
    urls: readonly [string, string],
    report: LookupReport,
  ) => Promise<string | null>
  /** Specs shorten the supervisor's timings. */
  readonly supervisor?: Partial<SupervisorOptions>
  readonly now?: () => number
}

const DEFAULT_CHECK_INTERVAL_MS = 5 * 60_000
const USER_KEEP = 32

/**
 * One route run on this node: the tunnel (VPN), the loopback front, the health and leak checks.
 * Fail-closed lives in `decide()`, asked on every connection by the front: a route that is not
 * `ready`, or whose verdict is `leak` (or `unknown` on a VPN), accepts nothing. A verdict belongs to
 * ONE tunnel instance: it is dropped to `unknown` whenever the tunnel goes down or relaunches, and a
 * check that was running for an earlier instance is discarded. The front (and its port) lives as long
 * as the controller, across `restart()`: a consumer holding the URL is refused while the route is not
 * allowed, never stranded on a closed port. A `proxy` route forwards on verdict `unknown` by design:
 * the front only dials the configured proxy, so nothing can leave through the node's own line.
 */
export class RouteController {
  private state: RouteState = 'unknown'
  private verdict: RouteVerdict = 'unknown'
  private exitIp: string | null = null
  private directIp: string | null = null
  private reason: string | null = null
  private since: number
  private lastCheckedAt: number | null = null
  private supervisor: WireproxySupervisor | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private checking: Promise<void> | undefined
  private checkingInstance = 0
  /** Bumped whenever the tunnel instance changes; a check is only valid for the one it started on. */
  private instance = 0
  private stopped = false
  private readonly users = new Map<string, RouteUser>()
  private readonly front: RouteFront

  constructor(
    private current: StoredRoute,
    private readonly deps: ControllerDeps,
  ) {
    this.since = this.now()
    this.front = new RouteFront({
      name: current.route.name,
      upstream: () => this.upstream(),
      decide: () => this.decide(),
      logger: deps.logger,
    })
  }

  get routeId(): string {
    return this.current.route.id
  }

  get rev(): number {
    return this.current.rev
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private get kind(): StoredRoute['route']['kind'] {
    return this.current.route.kind
  }

  /** The fail-closed point. */
  decide(): FrontDecision {
    if (this.state !== 'ready') return { allow: false, reason: `the route is ${this.state}` }
    if (this.verdict === 'leak')
      return {
        allow: false,
        reason: 'the route leaks: its exit address is the node own',
      }
    if (this.verdict === 'unknown' && this.kind === 'vpn-wireguard') {
      return {
        allow: false,
        reason: 'the route has not been proven to leave through the tunnel yet',
      }
    }
    return { allow: true }
  }

  private upstream(): FrontUpstream {
    const route = this.current.route
    if (route.kind === 'direct' || route.kind === 'home') return directUpstream
    if (route.kind === 'proxy') {
      const endpoint = (): { host: string; port: number } => ({
        host: route.config.host,
        port: route.config.port,
      })
      const auth = {
        ...(route.config.username === undefined ? {} : { username: route.config.username }),
        ...(this.current.password === null ? {} : { password: this.current.password }),
      }
      return route.config.scheme === 'socks5'
        ? socks5Upstream(endpoint, auth)
        : httpConnectUpstream(endpoint, auth)
    }
    return socks5Upstream(() => {
      const port = this.supervisor?.port
      return port === undefined ? null : { host: '127.0.0.1', port }
    })
  }

  private set(state: RouteState, reason: string | null): void {
    if (this.state !== state) this.since = this.now()
    this.state = state
    this.reason = reason
    this.enforce()
  }

  /** Cut open connections the moment the route stops being allowed. */
  private enforce(): void {
    if (!this.decide().allow) this.front.closeActive()
  }

  getRuntime(): RouteRuntime {
    return {
      state: this.state,
      verdict: this.verdict,
      exitIp: this.exitIp,
      directIp: this.directIp,
      reason: this.reason,
      since: this.since,
      lastCheckedAt: this.lastCheckedAt,
      frontPort: this.front.port,
      epoch: this.deps.epoch,
    }
  }

  usedBy(): RouteUser[] {
    return [...this.users.values()]
  }

  async start(): Promise<void> {
    this.stopped = false
    const port = await this.front.listen()
    this.deps.logger.info(
      `route "${this.current.route.name}" (${this.kind}) front on 127.0.0.1:${port}`,
    )
    const route = this.current.route
    if (route.kind === 'direct' || route.kind === 'home') {
      this.verdict = 'home'
      this.set('ready', null)
      return
    }
    this.set('starting', null)
    if (route.kind === 'proxy') {
      await this.checkNow()
      this.armTimer()
      return
    }
    await this.startTunnel()
  }

  private async startTunnel(): Promise<void> {
    const route = this.current.route
    if (route.kind !== 'vpn-wireguard') return
    if (this.current.lock !== null) {
      this.set('failed', `the keychain is locked: ${this.current.lock}`)
      return
    }
    if (this.current.privateKey === null) {
      this.set('failed', 'the route has no private key')
      return
    }
    const material: WireguardMaterial = {
      ...route.config,
      privateKey: this.current.privateKey,
    }
    let executable: WireproxyExecutable
    try {
      assertValidWireguard(material)
      executable = await this.deps.executable()
    } catch (err: unknown) {
      this.set('failed', err instanceof Error ? err.message : String(err))
      return
    }
    if (this.stopped) return
    const sup: WireproxySupervisor = new WireproxySupervisor(material, {
      name: route.name,
      binaryPath: executable.binaryPath,
      ...(executable.binaryArgs === undefined ? {} : { binaryArgs: executable.binaryArgs }),
      tmpRoot: this.deps.tmpRoot,
      logger: this.deps.logger,
      ...this.deps.supervisor,
      onState: (s) => void this.onSupervisor(s, sup),
    })
    this.supervisor = sup
    await sup.start()
    this.armTimer()
  }

  private async onSupervisor(s: SupervisorState, from: WireproxySupervisor): Promise<void> {
    if (this.stopped || from !== this.supervisor) return
    // Every state change is a new tunnel instance (or none): whatever was proven is void.
    this.instance += 1
    this.verdict = 'unknown'
    this.exitIp = null
    this.directIp = null
    if (s.ready) {
      // Ready is the tunnel; the verdict still has to be earned by a check before the front opens.
      this.set('ready', null)
      await this.checkNow()
      return
    }
    if (s.terminal === true) this.set('failed', s.error ?? 'the tunnel failed for good')
    else this.set(this.state === 'failed' ? 'failed' : 'down', s.error ?? 'the tunnel is down')
  }

  private armTimer(): void {
    if (this.timer !== undefined || this.stopped) return
    this.timer = setInterval(
      () => void this.checkNow(),
      this.deps.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS,
    )
    this.timer.unref()
  }

  /** One connection test plus leak check. Joins a check already running. */
  checkNow(): Promise<void> {
    if (this.checking === undefined || this.checkingInstance !== this.instance) {
      // A running check of an earlier tunnel instance proves nothing about this one.
      this.checkingInstance = this.instance
      const run: Promise<void> = this.runCheck().finally(() => {
        if (this.checking === run) this.checking = undefined
      })
      this.checking = run
    }
    return this.checking
  }

  private async runCheck(): Promise<void> {
    const route = this.current.route
    if (route.kind === 'direct' || route.kind === 'home') return
    if (route.kind === 'vpn-wireguard' && this.state !== 'ready') return
    const instance = this.instance
    const lookup = this.deps.lookup ?? ((up, urls, report) => agreedIp(up, urls, undefined, report))
    const urls = this.deps.echoUrls ?? DEFAULT_ECHO_URLS
    const why = { exit: [] as string[], direct: [] as string[] }
    const [exitIp, directIp] = await Promise.all([
      lookup(this.upstream(), urls, (r) => why.exit.push(r)),
      lookup(directUpstream, urls, (r) => why.direct.push(r)),
    ])
    for (const side of ['exit', 'direct'] as const) {
      if ((side === 'exit' ? exitIp : directIp) !== null) continue
      this.deps.logger.warn(
        `route "${route.name}" (${route.id}) leak check: no ${side} address (${why[side].join('; ') || 'no reason reported'})`,
        { meta: { routeId: route.id } },
      )
    }
    if (this.stopped || instance !== this.instance) return
    this.lastCheckedAt = this.now()
    this.exitIp = exitIp
    this.directIp = directIp
    const before = this.verdict
    this.verdict = nextVerdict(this.verdict, evaluateLeak({ exitIp, directIp }))
    if (route.kind === 'proxy' && this.state !== 'ready') {
      // A proxy is up once it carried a lookup; a failed lookup on a ready proxy changes nothing.
      if (exitIp === null) this.set('down', 'the proxy did not carry a lookup')
      else this.set('ready', null)
    }
    if (before !== this.verdict) {
      this.deps.logger.warn(`route "${route.name}" verdict ${before} -> ${this.verdict}`)
    }
    this.enforce()
  }

  async restart(next?: StoredRoute): Promise<void> {
    await this.stopTunnel()
    if (next !== undefined) this.current = next
    this.state = 'unknown'
    this.verdict = 'unknown'
    this.exitIp = null
    this.directIp = null
    this.reason = null
    this.lastCheckedAt = null
    this.since = this.now()
    await this.start()
  }

  /** Everything but the front: its listener (and port) outlives a restart. */
  private async stopTunnel(): Promise<void> {
    this.stopped = true
    this.instance += 1
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    const supervisor = this.supervisor
    this.supervisor = undefined
    await supervisor?.stop()
    this.front.closeActive()
  }

  async stop(): Promise<void> {
    await this.stopTunnel()
    await this.front.close()
  }

  /** The local proxy of this route, or the named reason it is not offered. */
  acquire(purpose: string, callerAddonId: string): AcquireResult {
    if (this.state === 'failed') {
      return {
        ok: false,
        reason: 'failed',
        detail: this.reason ?? 'the route failed',
      }
    }
    if (this.verdict === 'leak') {
      return {
        ok: false,
        reason: 'leak',
        detail: 'the route leaks: its exit address is the node own',
      }
    }
    const decision = this.decide()
    const port = this.front.port
    if (!decision.allow || port === null) {
      return {
        ok: false,
        reason: 'not-ready',
        detail: decision.allow ? 'the front is not listening' : decision.reason,
      }
    }
    const at = this.now()
    this.users.set(`${callerAddonId}\u0000${purpose}`, {
      addonId: callerAddonId,
      purpose,
      at,
    })
    if (this.users.size > USER_KEEP) {
      const oldest = [...this.users.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (oldest !== undefined) this.users.delete(oldest[0])
    }
    return {
      ok: true,
      socks5Url: `socks5h://127.0.0.1:${port}`,
      httpUrl: `http://127.0.0.1:${port}`,
      routeId: this.routeId,
      epoch: this.deps.epoch,
    }
  }
}
