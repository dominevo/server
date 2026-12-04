/**
 * One camera, one IP and one MAC: a small proxy container joins a macvlan network with a fixed
 * address and forwards the ONVIF and RTSP ports to this hub. Without the Docker socket nothing
 * here throws — the camera reports a named status instead.
 */
import { createHash } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { DockerSocketMissingError, type DockerTransport } from './docker-client.js'

export const MACVLAN_NETWORK = 'dominevo_onvif'
const PROXY_IMAGE = 'alpine/socat:latest'
const NAME_PREFIX = 'dominevo-onvif-'

export interface MacvlanNetworkConfig {
  readonly parent: string
  readonly subnet: string
  readonly gateway: string
}

export interface PortForward {
  /** Port the proxy listens on at the camera's own IP. */
  readonly listen: number
  /** Port on the hub it forwards to. */
  readonly port: number
}

export interface MacvlanTarget {
  readonly deviceId: number
  readonly ip: string
  readonly mac: string
  readonly hubHost: string
  readonly onvifTarget: PortForward
  readonly rtspTarget: PortForward
}

export type MacvlanOutcome =
  | { readonly ok: true; readonly containerId: string }
  | {
      readonly ok: false
      readonly status: 'docker-socket-missing' | 'docker-error'
      readonly detail: string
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

/** A locally-administered MAC derived from the endpoint uuid, so it survives restarts. */
export function macFromUuid(uuid: string): string {
  const hash = createHash('md5').update(`onvif-mac-${uuid}`).digest()
  return [0x02, hash[0] ?? 0, hash[1] ?? 0, hash[2] ?? 0, hash[3] ?? 0, hash[4] ?? 0]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(':')
}

export function containerName(deviceId: number): string {
  return `${NAME_PREFIX}${deviceId}`
}

/** The container create body for one camera. */
export function proxyContainerSpec(target: MacvlanTarget): Record<string, unknown> {
  const hub = assertIpv4(target.hubHost)
  const forward = (t: PortForward): string =>
    `socat TCP-LISTEN:${assertPort(t.listen)},fork,reuseaddr TCP:${hub}:${assertPort(t.port)} &`
  return {
    Image: PROXY_IMAGE,
    Entrypoint: ['/bin/sh'],
    Cmd: ['-c', `${forward(target.onvifTarget)} ${forward(target.rtspTarget)} wait`],
    MacAddress: target.mac,
    HostConfig: { NetworkMode: MACVLAN_NETWORK, RestartPolicy: { Name: 'unless-stopped' } },
    NetworkingConfig: {
      EndpointsConfig: {
        [MACVLAN_NETWORK]: {
          IPAMConfig: { IPv4Address: assertIpv4(target.ip) },
          MacAddress: target.mac,
        },
      },
    },
    Labels: { 'dominevo.export-onvif': String(target.deviceId) },
  }
}

function idOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('Id' in body)) return null
  return typeof body.Id === 'string' ? body.Id : null
}

export class MacvlanManager {
  private networkReady = false

  constructor(
    private readonly docker: DockerTransport,
    private readonly network: MacvlanNetworkConfig,
    private readonly logger: IScopedLogger,
  ) {}

  async add(target: MacvlanTarget): Promise<MacvlanOutcome> {
    const tags = { deviceId: target.deviceId }
    try {
      await this.ensureNetwork()
      await this.remove(target.deviceId)
      const created = await this.docker(
        'POST',
        `/containers/create?name=${containerName(target.deviceId)}`,
        proxyContainerSpec(target),
      )
      if (created.status >= 300)
        return this.failure(target.deviceId, `create refused (${created.status})`)
      const id = idOf(created.body)
      if (id === null) return this.failure(target.deviceId, 'create returned no id')
      const started = await this.docker('POST', `/containers/${id}/start`)
      if (started.status >= 300 && started.status !== 304) {
        return this.failure(target.deviceId, `start refused (${started.status})`)
      }
      this.logger.info('macvlan proxy running', { tags, meta: { ip: target.ip, mac: target.mac } })
      return { ok: true, containerId: id }
    } catch (err) {
      if (err instanceof DockerSocketMissingError) {
        this.logger.warn('macvlan unavailable: Docker socket is not mounted', {
          tags,
          meta: { error: err.message },
        })
        return { ok: false, status: 'docker-socket-missing', detail: err.message }
      }
      return this.failure(target.deviceId, err instanceof Error ? err.message : String(err))
    }
  }

  /** Remove the proxy of one camera; a missing container is fine. */
  async remove(deviceId: number): Promise<void> {
    try {
      const gone = await this.docker('DELETE', `/containers/${containerName(deviceId)}?force=true`)
      if (gone.status >= 300 && gone.status !== 404) {
        this.logger.warn('macvlan proxy removal refused', {
          tags: { deviceId },
          meta: { status: gone.status },
        })
      }
    } catch (err) {
      if (err instanceof DockerSocketMissingError) return
      this.logger.warn('macvlan proxy removal failed', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  private failure(deviceId: number, detail: string): MacvlanOutcome {
    this.logger.warn('macvlan proxy failed', { tags: { deviceId }, meta: { detail } })
    return { ok: false, status: 'docker-error', detail }
  }

  private async ensureNetwork(): Promise<void> {
    if (this.networkReady) return
    const existing = await this.docker('GET', `/networks/${MACVLAN_NETWORK}`)
    if (existing.status === 404) {
      const created = await this.docker('POST', '/networks/create', {
        Name: MACVLAN_NETWORK,
        Driver: 'macvlan',
        Options: { parent: this.network.parent },
        IPAM: { Config: [{ Subnet: this.network.subnet, Gateway: this.network.gateway }] },
      })
      if (created.status >= 300)
        throw new Error(`macvlan network create refused (${created.status})`)
    } else if (existing.status >= 300) {
      throw new Error(`macvlan network lookup refused (${existing.status})`)
    }
    this.networkReady = true
  }
}
