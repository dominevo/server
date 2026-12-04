/**
 * What runs for every exposed (instance, camera) pair: the ONVIF server, the RTSP front, the
 * WS-Discovery entry, the event feed and — in macvlan mode — the proxy container that gives the
 * camera its own IP and MAC. `start` and `stop` are idempotent; a failure of one camera is its
 * status, never an exception into the provider.
 */
import type { IScopedLogger } from '@dominevo/types'
import { type CameraGateway, loadCameraFacts } from './camera-bridge.js'
import type { EndpointBook } from './endpoint-book.js'
import type { InstanceRuntimeStatus, OnvifInstanceRow } from './device-export-provider.js'
import type { MacvlanManager, MacvlanNetworkConfig } from './macvlan/macvlan-manager.js'
import { macFromUuid } from './macvlan/macvlan-manager.js'
import type { DiscoveredDevice } from './onvif/discovery.js'
import { startOnvifServer } from './onvif/server.js'
import type { OnvifServerHandle } from './onvif/types.js'
import { startRtspFront, type RtspFrontHandle } from './rtsp/rtsp-front.js'
import {
  addressingOf,
  endpointKey,
  MACVLAN_ONVIF_PORT,
  MACVLAN_RTSP_PORT,
  type OnvifEndpointBody,
  RTSP_PORT_OFFSET,
} from './settings-schema.js'

const MANUFACTURER = 'Dominevo'
const MODEL = 'Camera export'
const FIRMWARE = '1.0'
const DEFAULT_FPS = 15

export interface DiscoveryRegistry {
  add(device: DiscoveredDevice): void
  remove(uuid: string): void
}

export interface EndpointRuntimeDeps {
  readonly gateway: CameraGateway
  readonly logger: IScopedLogger
  readonly book: EndpointBook
  readonly discovery: DiscoveryRegistry
  /** The macvlan manager for a network, or null when none is configured. */
  readonly macvlanFor: (network: MacvlanNetworkConfig) => MacvlanManager
}

interface Running {
  readonly instanceId: string
  readonly endpoint: OnvifEndpointBody
  readonly address: string
  readonly onvif: OnvifServerHandle
  readonly rtsp: RtspFrontHandle
  readonly stopEvents: () => void
  readonly macvlanDeviceId: number | null
  readonly macvlan: MacvlanManager | null
}

/** The next free address of the range, skipping what other endpoints of the instance hold. */
export function nextMacvlanIp(rangeStart: string, taken: ReadonlySet<string>): string {
  const parts = rangeStart.split('.').map(Number)
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    throw new Error(`Invalid macvlan range start: ${rangeStart}`)
  }
  for (let offset = 0; offset < 256; offset += 1) {
    const last = (parts[3] ?? 0) + offset
    if (last > 254) break
    const ip = `${parts[0]}.${parts[1]}.${parts[2]}.${last}`
    if (!taken.has(ip)) return ip
  }
  throw new Error(`No free macvlan address from ${rangeStart}`)
}

export class EndpointRuntime {
  private readonly running = new Map<string, Running>()
  private readonly errors = new Map<string, string>()

  constructor(private readonly deps: EndpointRuntimeDeps) {}

  async start(instance: OnvifInstanceRow, endpoint: OnvifEndpointBody): Promise<void> {
    const { gateway, logger } = this.deps
    const key = endpointKey(instance.id, endpoint.deviceId)
    const tags = { deviceId: endpoint.deviceId }
    await this.stop(instance.id, endpoint.deviceId)
    this.errors.delete(key)
    try {
      if (
        (instance.body.username ?? '').length === 0 ||
        (instance.body.password ?? '').length === 0
      ) {
        throw new Error('credentials-missing')
      }
      const facts = await loadCameraFacts(gateway, endpoint.deviceId)
      if (facts.profiles.length === 0) throw new Error('the camera has no enabled stream profile')
      const hubHost = await gateway.hubHost()
      if (hubHost === null) throw new Error('the hub has no internal address to advertise')
      const username = instance.body.username ?? ''
      const password = instance.body.password ?? ''
      const macvlanMode = addressingOf(instance.body) === 'macvlan'

      let advertiseHost = hubHost
      let onvifAdvertised = endpoint.port
      let rtspAdvertised = endpoint.port + RTSP_PORT_OFFSET
      let macvlan: MacvlanManager | null = null
      let mac = endpoint.mac
      if (macvlanMode) {
        const ip = await this.macvlanIp(instance, endpoint)
        advertiseHost = ip
        onvifAdvertised = MACVLAN_ONVIF_PORT
        rtspAdvertised = MACVLAN_RTSP_PORT
        mac = macFromUuid(endpoint.uuid)
        macvlan = this.deps.macvlanFor({
          parent: instance.body.macvlanParent ?? '',
          subnet: instance.body.macvlanSubnet ?? '',
          gateway: instance.body.macvlanGateway ?? '',
        })
      }

      const rtsp = await startRtspFront(
        {
          deviceId: endpoint.deviceId,
          port: endpoint.port + RTSP_PORT_OFFSET,
          username,
          password,
          profiles: facts.profiles.map((p, i) => ({ name: `profile_${i}`, upstreamUrl: p.url })),
          backchannel: facts.capabilities.hasBackchannel,
        },
        { gateway, logger },
      )
      let onvif: OnvifServerHandle
      try {
        onvif = await startOnvifServer(
          {
            deviceId: endpoint.deviceId,
            deviceName: endpoint.name,
            uuid: endpoint.uuid,
            serial: endpoint.serial,
            mac,
            manufacturer: MANUFACTURER,
            model: MODEL,
            firmwareVersion: FIRMWARE,
            advertiseHost,
            advertisePort: onvifAdvertised,
            port: endpoint.port,
            username,
            password,
            streams: facts.profiles.map((p, i) => ({
              name: `profile_${i}`,
              rtspUrl: `rtsp://${advertiseHost}:${rtspAdvertised}/profile_${i}`,
              width: p.width,
              height: p.height,
              videoCodec: p.videoCodec,
              fps: DEFAULT_FPS,
            })),
            capabilities: facts.capabilities,
          },
          {
            getSnapshot: async () => {
              const image = await gateway.snapshot(endpoint.deviceId)
              if (image === null) throw new Error('no snapshot available')
              return image
            },
            ptz: facts.capabilities.hasPtz
              ? {
                  continuousMove: (move) => gateway.ptzMove(endpoint.deviceId, move),
                  stop: () => gateway.ptzStop(endpoint.deviceId),
                }
              : null,
            logger,
          },
        )
      } catch (err) {
        await rtsp.close()
        throw err
      }
      const stopEvents = gateway.watchEvents(endpoint.deviceId, (event) => onvif.emit(event))
      const address = `http://${advertiseHost}:${onvifAdvertised}/onvif/device_service`
      this.deps.discovery.add({
        deviceId: endpoint.deviceId,
        uuid: endpoint.uuid,
        xaddr: address,
        scopes: [
          'onvif://www.onvif.org/type/video_encoder',
          'onvif://www.onvif.org/Profile/S',
          `onvif://www.onvif.org/name/${encodeURIComponent(endpoint.name)}`,
        ],
      })
      this.running.set(key, {
        instanceId: instance.id,
        endpoint,
        address,
        onvif,
        rtsp,
        stopEvents,
        macvlanDeviceId: macvlan === null ? null : endpoint.deviceId,
        macvlan,
      })
      if (macvlan !== null) {
        const outcome = await macvlan.add({
          deviceId: endpoint.deviceId,
          ip: advertiseHost,
          mac,
          hubHost,
          onvifTarget: { listen: MACVLAN_ONVIF_PORT, port: endpoint.port },
          rtspTarget: { listen: MACVLAN_RTSP_PORT, port: endpoint.port + RTSP_PORT_OFFSET },
        })
        if (!outcome.ok) this.errors.set(key, outcome.status)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.errors.set(key, message)
      logger.warn('ONVIF endpoint could not start', {
        tags,
        meta: { instanceId: instance.id, error: message },
      })
    }
  }

  async stop(instanceId: string, deviceId: number): Promise<void> {
    const key = endpointKey(instanceId, deviceId)
    this.errors.delete(key)
    const running = this.running.get(key)
    if (running === undefined) return
    this.running.delete(key)
    running.stopEvents()
    this.deps.discovery.remove(running.endpoint.uuid)
    await Promise.all([running.onvif.close(), running.rtsp.close()])
    if (running.macvlan !== null && running.macvlanDeviceId !== null) {
      await running.macvlan.remove(running.macvlanDeviceId)
    }
  }

  async stopAll(): Promise<void> {
    for (const run of [...this.running.values()])
      await this.stop(run.instanceId, run.endpoint.deviceId)
  }

  status(instanceId: string): InstanceRuntimeStatus {
    const failures = [...this.errors.entries()].filter(([key]) => key.startsWith(`${instanceId}:`))
    const first = failures[0]
    return first === undefined ? { state: 'ok' } : { state: 'error', error: first[1] }
  }

  addressOf(endpoint: OnvifEndpointBody): string | null {
    return this.running.get(endpointKey(endpoint.instanceId, endpoint.deviceId))?.address ?? null
  }

  private async macvlanIp(
    instance: OnvifInstanceRow,
    endpoint: OnvifEndpointBody,
  ): Promise<string> {
    if (endpoint.ip !== undefined) return endpoint.ip
    const start = instance.body.macvlanIpRangeStart
    if (start === undefined || start.length === 0)
      throw new Error('macvlan needs a first address of the range')
    const taken = new Set(
      this.deps.book.list(instance.id).flatMap((e) => (e.ip === undefined ? [] : [e.ip])),
    )
    const ip = nextMacvlanIp(start, taken)
    await this.deps.book.setIp(instance.id, endpoint.deviceId, ip)
    return ip
  }
}
