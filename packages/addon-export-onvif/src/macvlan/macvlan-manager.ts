/**
 * One camera, one IP and one MAC: a small proxy container joins the docker macvlan network THE HUB
 * ITSELF is on, with a fixed address, and forwards the ONVIF and RTSP ports to the hub's address
 * on that same network. A macvlan child cannot reach its parent host, but containers on one macvlan
 * network reach each other — that is the only path that works, so a hub that is not on a macvlan
 * network serves nothing in macvlan mode. Without the Docker socket nothing here throws: the camera
 * reports a named status instead.
 */
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { hostname } from 'node:os'
import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import { DockerSocketMissingError, type DockerTransport, pullFailure } from './docker-client.js'

/** Pinned: a moving tag would change what runs as a privileged-adjacent proxy without a deploy. */
export const PROXY_IMAGE = 'alpine/socat'
export const PROXY_IMAGE_TAG = '1.8.0.1'
const NAME_PREFIX = 'dominevo-onvif-'
const LABEL_INSTANCE = 'dominevo.export-onvif.instance'
const LABEL_DEVICE = 'dominevo.export-onvif.device'
const PROBE_BUDGET_MS = 5000
const PROBE_STEP_MS = 250
const PROBE_CONNECT_MS = 1000

export type MacvlanStatus =
  | 'docker-socket-missing'
  | 'docker-error'
  | 'hub-not-on-macvlan'
  | 'proxy-image-pull-failed'
  | 'proxy-unreachable'

export interface PortForward {
  /** Port the proxy listens on at the camera's own IP. */
  readonly listen: number
  /** Port on the hub it forwards to. */
  readonly port: number
}

export interface MacvlanKey {
  readonly instanceId: string
  readonly deviceId: number
}

export interface MacvlanTarget extends MacvlanKey {
  readonly network: string
  readonly ip: string
  readonly mac: string
  /** The hub's own address on `network`. */
  readonly hubHost: string
  readonly onvifTarget: PortForward
  readonly rtspTarget: PortForward
}

export type MacvlanOutcome =
  | { readonly ok: true; readonly containerId: string }
  | { readonly ok: false; readonly status: MacvlanStatus; readonly detail: string }

export type NetworkResolution =
  | { readonly ok: true; readonly network: string; readonly hubIp: string }
  | { readonly ok: false; readonly status: MacvlanStatus; readonly detail: string }

export type TcpProbe = (host: string, port: number, timeoutMs: number) => Promise<boolean>

export interface MacvlanOptions {
  /** Ids or names this process is known by to Docker; the hub inspects itself through them. */
  readonly selfRefs?: () => readonly string[]
  readonly probe?: TcpProbe
  readonly probeBudgetMs?: number
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** Only four dotted octets are ever interpolated into the proxy's shell command. */
export function assertIpv4(ip: string): string {
  const m = IPV4.exec(ip)
  if (m === null || m.slice(1).some((o) => Number(o) > 255))
    throw new Error(`Invalid IPv4 address: ${ip}`)
  return ip
}

function assertPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid port: ${port}`)
  return port
}

function safeName(text: string): string {
  return text.replace(/[^a-zA-Z0-9_.-]/g, '_')
}

export function containerName(key: MacvlanKey): string {
  return `${NAME_PREFIX}${safeName(key.instanceId)}-${key.deviceId}`
}

/** The container create body for one camera. */
export function proxyContainerSpec(target: MacvlanTarget): Record<string, unknown> {
  const hub = assertIpv4(target.hubHost)
  const forward = (t: PortForward): string =>
    `socat TCP-LISTEN:${assertPort(t.listen)},fork,reuseaddr TCP:${hub}:${assertPort(t.port)} &`
  return {
    Image: `${PROXY_IMAGE}:${PROXY_IMAGE_TAG}`,
    Entrypoint: ['/bin/sh'],
    Cmd: ['-c', `${forward(target.onvifTarget)} ${forward(target.rtspTarget)} wait`],
    MacAddress: target.mac,
    HostConfig: { NetworkMode: target.network, RestartPolicy: { Name: 'unless-stopped' } },
    NetworkingConfig: {
      EndpointsConfig: {
        [target.network]: {
          IPAMConfig: { IPv4Address: assertIpv4(target.ip) },
          MacAddress: target.mac,
        },
      },
    },
    Labels: { [LABEL_INSTANCE]: target.instanceId, [LABEL_DEVICE]: String(target.deviceId) },
  }
}

const InspectSchema = z.object({
  NetworkSettings: z.object({
    Networks: z.record(z.string(), z.object({ IPAddress: z.string().optional() })),
  }),
})
const NetworkSchema = z.object({ Driver: z.string() })
const CreatedSchema = z.object({ Id: z.string() })
const ListedSchema = z.array(
  z.object({ Id: z.string(), Labels: z.record(z.string(), z.string()).optional() }),
)

export const tcpProbe: TcpProbe = (host, port, timeoutMs) =>
  new Promise((resolve) => {
    const socket = connect({ host, port })
    const done = (ok: boolean): void => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })

function mountinfoRefs(): readonly string[] {
  try {
    const text = readFileSync('/proc/self/mountinfo', 'utf8')
    const m = /\/containers\/([0-9a-f]{64})\//.exec(text)
    return m?.[1] === undefined ? [] : [m[1]]
  } catch {
    return []
  }
}

function defaultSelfRefs(): readonly string[] {
  return [hostname(), ...mountinfoRefs()]
}

export class MacvlanManager {
  private imageReady = false
  private readonly selfRefs: () => readonly string[]
  private readonly probe: TcpProbe
  private readonly probeBudgetMs: number

  constructor(
    private readonly docker: DockerTransport,
    private readonly logger: IScopedLogger,
    options: MacvlanOptions = {},
  ) {
    this.selfRefs = options.selfRefs ?? defaultSelfRefs
    this.probe = options.probe ?? tcpProbe
    this.probeBudgetMs = options.probeBudgetMs ?? PROBE_BUDGET_MS
  }

  /**
   * The macvlan network the hub is on, and the hub's address there. `preferred` names the network
   * the operator picked; blank means the hub's own macvlan network.
   */
  async resolveNetwork(preferred: string | undefined): Promise<NetworkResolution> {
    try {
      const joined = await this.hubNetworks()
      if (joined === null) {
        return {
          ok: false,
          status: 'docker-error',
          detail: 'the hub container could not be inspected',
        }
      }
      for (const [name, ip] of joined) {
        if (preferred !== undefined && preferred.length > 0 && name !== preferred) continue
        if (ip === undefined || ip.length === 0) continue
        const net = await this.docker('GET', `/networks/${encodeURIComponent(name)}`)
        const parsed = NetworkSchema.safeParse(net.body)
        if (net.status < 300 && parsed.success && parsed.data.Driver === 'macvlan') {
          return { ok: true, network: name, hubIp: ip }
        }
      }
      return {
        ok: false,
        status: 'hub-not-on-macvlan',
        detail:
          preferred !== undefined && preferred.length > 0
            ? `the hub is not on the macvlan network "${preferred}"`
            : 'the hub is not on a docker macvlan network',
      }
    } catch (err) {
      if (err instanceof DockerSocketMissingError) {
        return { ok: false, status: 'docker-socket-missing', detail: err.message }
      }
      return {
        ok: false,
        status: 'docker-error',
        detail: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async add(target: MacvlanTarget): Promise<MacvlanOutcome> {
    const tags = { deviceId: target.deviceId }
    try {
      const pulled = await this.ensureImage()
      if (!pulled.ok) return this.failure(target.deviceId, 'proxy-image-pull-failed', pulled.detail)
      await this.remove(target)
      const created = await this.docker(
        'POST',
        `/containers/create?name=${encodeURIComponent(containerName(target))}`,
        proxyContainerSpec(target),
      )
      const id = CreatedSchema.safeParse(created.body)
      if (created.status >= 300 || !id.success) {
        return this.failure(target.deviceId, 'docker-error', `create refused (${created.status})`)
      }
      const started = await this.docker('POST', `/containers/${id.data.Id}/start`)
      if (started.status >= 300 && started.status !== 304) {
        return this.failure(target.deviceId, 'docker-error', `start refused (${started.status})`)
      }
      const reachable = await this.waitReachable(target)
      if (reachable !== null) return this.failure(target.deviceId, 'proxy-unreachable', reachable)
      this.logger.info('macvlan proxy running', { tags, meta: { ip: target.ip, mac: target.mac } })
      return { ok: true, containerId: id.data.Id }
    } catch (err) {
      if (err instanceof DockerSocketMissingError) {
        this.logger.warn('macvlan unavailable: Docker socket is not mounted', {
          tags,
          meta: { error: err.message },
        })
        return { ok: false, status: 'docker-socket-missing', detail: err.message }
      }
      return this.failure(
        target.deviceId,
        'docker-error',
        err instanceof Error ? err.message : String(err),
      )
    }
  }

  /** Remove the proxy of one camera; a missing container is fine. */
  async remove(key: MacvlanKey): Promise<void> {
    try {
      const gone = await this.docker(
        'DELETE',
        `/containers/${encodeURIComponent(containerName(key))}?force=true`,
      )
      if (gone.status >= 300 && gone.status !== 404) {
        this.logger.warn('macvlan proxy removal refused', {
          tags: { deviceId: key.deviceId },
          meta: { status: gone.status },
        })
      }
    } catch (err) {
      if (err instanceof DockerSocketMissingError) return
      this.logger.warn('macvlan proxy removal failed', {
        tags: { deviceId: key.deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /** Remove every proxy container no endpoint claims (left behind by a crash or a deleted target). */
  async sweep(claimed: ReadonlySet<string>): Promise<number> {
    try {
      const filters = encodeURIComponent(JSON.stringify({ label: [LABEL_INSTANCE] }))
      const listed = await this.docker('GET', `/containers/json?all=true&filters=${filters}`)
      const rows = ListedSchema.safeParse(listed.body)
      if (listed.status >= 300 || !rows.success) return 0
      let removed = 0
      for (const row of rows.data) {
        const instanceId = row.Labels?.[LABEL_INSTANCE]
        const deviceId = Number(row.Labels?.[LABEL_DEVICE])
        if (instanceId === undefined || !Number.isInteger(deviceId)) continue
        if (claimed.has(`${instanceId}:${deviceId}`)) continue
        await this.remove({ instanceId, deviceId })
        this.logger.info('orphan macvlan proxy removed', {
          tags: { deviceId },
          meta: { instanceId },
        })
        removed += 1
      }
      return removed
    } catch (err) {
      if (!(err instanceof DockerSocketMissingError)) {
        this.logger.warn('macvlan sweep failed', {
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
      }
      return 0
    }
  }

  private failure(deviceId: number, status: MacvlanStatus, detail: string): MacvlanOutcome {
    this.logger.warn('macvlan proxy failed', { tags: { deviceId }, meta: { status, detail } })
    return { ok: false, status, detail }
  }

  /** The networks of the hub container with its address on each, or null when it cannot be found. */
  private async hubNetworks(): Promise<ReadonlyMap<string, string | undefined> | null> {
    for (const ref of this.selfRefs()) {
      const reply = await this.docker('GET', `/containers/${encodeURIComponent(ref)}/json`)
      const parsed = InspectSchema.safeParse(reply.body)
      if (reply.status < 300 && parsed.success) {
        return new Map(
          Object.entries(parsed.data.NetworkSettings.Networks).map(([n, v]) => [n, v.IPAddress]),
        )
      }
    }
    return null
  }

  private async ensureImage(): Promise<{ ok: true } | { ok: false; detail: string }> {
    if (this.imageReady) return { ok: true }
    const ref = `${PROXY_IMAGE}:${PROXY_IMAGE_TAG}`
    const have = await this.docker('GET', `/images/${PROXY_IMAGE}:${PROXY_IMAGE_TAG}/json`)
    if (have.status < 300) {
      this.imageReady = true
      return { ok: true }
    }
    const pulled = await this.docker(
      'POST',
      `/images/create?fromImage=${encodeURIComponent(PROXY_IMAGE)}&tag=${encodeURIComponent(PROXY_IMAGE_TAG)}`,
    )
    if (pulled.status >= 300)
      return { ok: false, detail: `pull of ${ref} refused (${pulled.status})` }
    const streamed = pullFailure(pulled.body)
    if (streamed !== null) return { ok: false, detail: `pull of ${ref} failed: ${streamed}` }
    this.imageReady = true
    return { ok: true }
  }

  /** null when both proxy ports answer within the budget, else the reason. */
  private async waitReachable(target: MacvlanTarget): Promise<string | null> {
    const ports = [target.onvifTarget.listen, target.rtspTarget.listen]
    const deadline = Date.now() + this.probeBudgetMs
    let missing = ports
    for (;;) {
      const answers = await Promise.all(
        missing.map((p) => this.probe(target.ip, p, PROBE_CONNECT_MS)),
      )
      missing = missing.filter((_, i) => !answers[i])
      if (missing.length === 0) return null
      if (Date.now() >= deadline)
        return `${target.ip}:${missing.join(',')} did not answer from the hub`
      await new Promise((resolve) => setTimeout(resolve, PROBE_STEP_MS))
    }
  }
}
