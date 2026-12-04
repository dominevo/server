/**
 * What runs for every exposed (instance, camera) pair: the ONVIF server, the RTSP front, the
 * WS-Discovery entry, the event feed and — in macvlan mode — the proxy container that gives the
 * camera its own IP and MAC. `start` and `stop` are idempotent; a failure of one camera is its
 * status, never an exception into the provider, and a start that fails half-way closes whatever it
 * had already opened.
 */
import type { IScopedLogger } from '@dominevo/types'
import { type CameraGateway, loadCameraFacts } from './camera-bridge.js'
import type { InstanceRuntimeStatus, OnvifInstanceRow } from './device-export-provider.js'
import type { EndpointBook } from './endpoint-book.js'
import type { MacvlanManager } from './macvlan/macvlan-manager.js'
import type { DiscoveredDevice } from './onvif/discovery.js'
import { startOnvifServer } from './onvif/server.js'
import type { OnvifServerHandle } from './onvif/types.js'
import { type RtspFrontHandle, startRtspFront } from './rtsp/rtsp-front.js'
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
  readonly macvlan: MacvlanManager
}

interface Running {
  readonly instanceId: string
  readonly endpoint: OnvifEndpointBody
  readonly address: string
  readonly onvif: OnvifServerHandle
  readonly rtsp: RtspFrontHandle
  readonly stopEvents: () => void
}

interface Failure {
  readonly instanceId: string
  readonly message: string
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
  private readonly failures = new Map<string, Failure>()

  constructor(private readonly deps: EndpointRuntimeDeps) {}

  async start(instance: OnvifInstanceRow, endpoint: OnvifEndpointBody): Promise<void> {
    const { gateway, logger } = this.deps
    const key = endpointKey(instance.id, endpoint.deviceId)
    const tags = { deviceId: endpoint.deviceId }
    await this.stop(instance.id, endpoint.deviceId)
    /** Undo steps, newest first, for a start that fails half-way. */
    const undo: (() => Promise<void> | void)[] = []
    try {
      if (
        (instance.body.username ?? '').length === 0 ||
        (instance.body.password ?? '').length === 0
      ) {
        throw new Error('credentials-missing')
      }
      const username = instance.body.username ?? ''
      const password = instance.body.password ?? ''
      const macvlanMode = addressingOf(instance.body) === 'macvlan'

      let advertiseHost = ''
      let proxyHubHost = ''
      let network = ''
      let onvifAdvertised = endpoint.port
      let rtspAdvertised = endpoint.port + RTSP_PORT_OFFSET
      if (macvlanMode) {
        const resolved = await this.deps.macvlan.resolveNetwork(instance.body.macvlanNetwork)
        if (!resolved.ok) {
          this.fail(key, instance.id, resolved.status, endpoint.deviceId, resolved.detail)
          return
        }
        network = resolved.network
        proxyHubHost = resolved.hubIp
        advertiseHost = await this.macvlanIp(instance, endpoint)
        onvifAdvertised = MACVLAN_ONVIF_PORT
        rtspAdvertised = MACVLAN_RTSP_PORT
      } else {
        const hubHost = await gateway.hubHost()
        if (hubHost === null) throw new Error('the hub has no internal address to advertise')
        advertiseHost = hubHost
      }

      const facts = await loadCameraFacts(gateway, endpoint.deviceId)
      if (facts.profiles.length === 0) throw new Error('the camera has no enabled stream profile')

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
      undo.push(() => rtsp.close())
      const onvif = await startOnvifServer(
        {
          deviceId: endpoint.deviceId,
          deviceName: endpoint.name,
          uuid: endpoint.uuid,
          serial: endpoint.serial,
          mac: endpoint.mac,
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
                relativeMove: (move) => gateway.ptzRelative(endpoint.deviceId, move),
                goHome: () => gateway.ptzHome(endpoint.deviceId),
                presets: async () =>
                  (await gateway.ptzPresets(endpoint.deviceId)).map((p) => ({
                    token: p.id,
                    name: p.name,
                  })),
                gotoPreset: (token) => gateway.ptzGoto(endpoint.deviceId, token),
                savePreset: async (token, name) => {
                  await gateway.ptzSave(endpoint.deviceId, token, name)
                  return token
                },
                removePreset: (token) => gateway.ptzRemove(endpoint.deviceId, token),
              }
            : null,
          logger,
        },
      )
      undo.push(() => onvif.close())
      const stopEvents = gateway.watchEvents(endpoint.deviceId, (event) => onvif.emit(event))
      undo.push(() => stopEvents())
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
      undo.push(() => this.deps.discovery.remove(endpoint.uuid))
      this.running.set(key, { instanceId: instance.id, endpoint, address, onvif, rtsp, stopEvents })
      this.failures.delete(key)
      if (macvlanMode) {
        const outcome = await this.deps.macvlan.add({
          instanceId: instance.id,
          deviceId: endpoint.deviceId,
          network,
          ip: advertiseHost,
          mac: endpoint.mac,
          hubHost: proxyHubHost,
          onvifTarget: { listen: MACVLAN_ONVIF_PORT, port: endpoint.port },
          rtspTarget: { listen: MACVLAN_RTSP_PORT, port: endpoint.port + RTSP_PORT_OFFSET },
        })
        if (!outcome.ok)
          this.fail(key, instance.id, outcome.status, endpoint.deviceId, outcome.detail)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.running.delete(key)
      for (const step of undo.reverse()) {
        try {
          await step()
        } catch (undoErr) {
          logger.warn('ONVIF endpoint cleanup failed', {
            tags,
            meta: { error: undoErr instanceof Error ? undoErr.message : String(undoErr) },
          })
        }
      }
      this.fail(key, instance.id, message, endpoint.deviceId, message)
    }
  }

  async stop(instanceId: string, deviceId: number): Promise<void> {
    const key = endpointKey(instanceId, deviceId)
    this.failures.delete(key)
    const running = this.running.get(key)
    if (running !== undefined) {
      this.running.delete(key)
      running.stopEvents()
      this.deps.discovery.remove(running.endpoint.uuid)
      await Promise.all([running.onvif.close(), running.rtsp.close()])
    }
    await this.deps.macvlan.remove({ instanceId, deviceId })
  }

  /** Stop every endpoint of one instance, running or not (a failed one may still own a proxy). */
  async stopInstance(instanceId: string): Promise<void> {
    const ids = new Set<number>([
      ...this.deps.book.list(instanceId).map((e) => e.deviceId),
      ...[...this.running.values()]
        .filter((r) => r.instanceId === instanceId)
        .map((r) => r.endpoint.deviceId),
    ])
    for (const deviceId of ids) await this.stop(instanceId, deviceId)
  }

  async stopAll(): Promise<void> {
    for (const run of [...this.running.values()])
      await this.stop(run.instanceId, run.endpoint.deviceId)
  }

  /** Remove proxy containers no exposed endpoint of a macvlan instance claims. */
  sweepOrphans(claimed: ReadonlySet<string>): Promise<number> {
    return this.deps.macvlan.sweep(claimed)
  }

  status(instanceId: string): InstanceRuntimeStatus {
    for (const failure of this.failures.values()) {
      if (failure.instanceId === instanceId) return { state: 'error', error: failure.message }
    }
    return { state: 'ok' }
  }

  addressOf(endpoint: OnvifEndpointBody): string | null {
    return this.running.get(endpointKey(endpoint.instanceId, endpoint.deviceId))?.address ?? null
  }

  private fail(
    key: string,
    instanceId: string,
    status: string,
    deviceId: number,
    detail: string,
  ): void {
    this.failures.set(key, { instanceId, message: status })
    this.deps.logger.warn('ONVIF endpoint could not start', {
      tags: { deviceId },
      meta: { instanceId, status, detail },
    })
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
