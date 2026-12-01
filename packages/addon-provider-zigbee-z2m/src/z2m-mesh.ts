/**
 * The Zigbee network as `device-mesh`. Held answers come from what the server already told us (the
 * device table, and the last network map); a scan is only ever started by an explicit `refresh` or
 * `readNow`. Zigbee2MQTT's own map scan queries the coordinator and the routers, never an end
 * device, so a battery node is never woken: its links are what its parent router reports.
 */
import type {
  IDeviceMeshProvider,
  MeshFeatures,
  MeshJoinState,
  MeshNodeEndpoint,
  MeshLink,
  MeshNetworkInfo,
  MeshNode,
  MeshNodeDiagnostics,
  MeshPower,
  MeshOpenJoinInput,
  MeshReadNowResult,
  MeshRefreshResult,
  MeshRemoveNodeResult,
  MeshRole,
  MeshTopology,
} from '@dominevo/types'
import { errMsg, MESH_SCAN_TIMEOUT_MS } from '@dominevo/types'
import type { Z2mBridgeInfo, Z2mDevice, Z2mNetworkMap, Z2mState } from './z2m-protocol.js'
import type { Z2mHub } from './z2m-hub.js'
import { z2mImages, type Z2mImageCache } from './z2m-images.js'
import { Z2mNetworkMapSchema } from './z2m-protocol.js'
import {
  joinStateOf,
  requestPermitJoin,
  requestRemove,
  Z2M_CREDENTIAL_KINDS,
  Z2M_PERMIT_JOIN_MAX_S,
} from './z2m-join.js'

/** The addon whose data plane serves the pictures (`/addon/<id>/…` on the hub). */
export const Z2M_ADDON_ID = 'provider-zigbee-z2m'

/** A full scan walks every router: it can take minutes on a large network.
 * Kept below `MESH_SCAN_TIMEOUT_MS`, the cap's request timeout, so the provider answers before the transport gives up. */
export const Z2M_MAP_SCAN_TIMEOUT_MS = MESH_SCAN_TIMEOUT_MS - 60_000

export interface HeldMap {
  readonly readAt: number
  readonly map: Z2mNetworkMap
}

export interface MeshInputs {
  readonly table: ReadonlyMap<string, Z2mDevice>
  readonly held: HeldMap | null
  readonly availability: (ieee: string) => boolean | null
  readonly deviceIdOf: (ieee: string) => number | null
  /** The bridge's own description (`bridge/info`); null until the server has sent it. */
  readonly bridge: Z2mBridgeInfo | null
  /** The merged last state of a device (every listed device, adopted or not); null = none seen. */
  readonly stateOf: (ieee: string) => Z2mState | null
  /** The hub-relative picture URL of a model once cached; null = none yet (a download may start). */
  readonly imageRef: (model: string | null, icon: string | null) => string | null
}

/** Ms epoch from a `last_seen` the server published (epoch ms, or an ISO-8601 string); null = unusable. */
export function lastSeenOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null
  if (typeof value !== 'string') return null
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : at
}

export function linkQualityOf(state: Z2mState | null): number | null {
  const value = state?.['linkquality']
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function powerOf(device: Z2mDevice | undefined, type: string): MeshPower {
  const source = device?.power_source?.toLowerCase() ?? ''
  if (source.startsWith('battery')) return 'battery'
  if (source.includes('mains') || source.includes('dc source')) return 'mains'
  // A coordinator and a router are mains-fed by definition of the Zigbee roles.
  return type === 'Coordinator' || type === 'Router' ? 'mains' : 'unknown'
}

function roleOf(type: string, power: MeshPower): MeshRole {
  if (type === 'Coordinator') return 'coordinator'
  if (type === 'Router') return 'router'
  if (type === 'EndDevice') return power === 'battery' ? 'sleepy-end-device' : 'end-device'
  return 'unknown'
}

export interface Endpoints {
  readonly from: string
  readonly to: string
}

export function endpointsOf(link: Z2mNetworkMap['value']['links'][number]): Endpoints | null {
  const from = link.sourceIeeeAddr ?? link.source?.ieeeAddr
  const to = link.targetIeeeAddr ?? link.target?.ieeeAddr
  return from !== undefined && to !== undefined ? { from, to } : null
}

function hexOf(extendedPanId: string | readonly number[]): string {
  if (typeof extendedPanId === 'string') return extendedPanId.replace(/^0x/i, '').toLowerCase()
  return extendedPanId.map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The Zigbee network `bridge/info` describes; null when the server gave no extended PAN id to key it by. */
export function networkOf(bridge: Z2mBridgeInfo | null): MeshNetworkInfo | null {
  const net = bridge?.network
  if (net?.extended_pan_id === undefined) return null
  const id = hexOf(net.extended_pan_id)
  if (id === '') return null
  return {
    id,
    name: null,
    technology: 'zigbee',
    channel: net.channel ?? null,
    panId: net.pan_id ?? null,
  }
}

/** The topology the server told us about; links only once a map has been scanned. */
export function buildTopology(input: MeshInputs): MeshTopology {
  const mapNodes = new Map(input.held?.map.value.nodes.map((n) => [n.ieeeAddr, n]) ?? [])
  const links: MeshLink[] = []
  const quality = new Map<string, number>()
  for (const link of input.held?.map.value.links ?? []) {
    const ends = endpointsOf(link)
    if (ends === null) continue
    const lqi = link.linkquality ?? link.lqi ?? null
    links.push({
      from: ends.from,
      to: ends.to,
      kind: (link.routes?.length ?? 0) > 0 ? 'route' : 'neighbor',
      lqi,
      rssi: null,
    })
    if (lqi !== null) quality.set(ends.to, Math.max(quality.get(ends.to) ?? 0, lqi))
  }
  const nodes: MeshNode[] = []
  const seen = new Set<string>()
  const push = (ieee: string, device: Z2mDevice | undefined): void => {
    seen.add(ieee)
    const fromMap = mapNodes.get(ieee)
    const type = device?.type ?? fromMap?.type ?? 'unknown'
    const power = powerOf(device, type)
    const state = input.stateOf(ieee)
    const model = device?.definition?.model ?? null
    nodes.push({
      deviceId: input.deviceIdOf(ieee),
      nodeKey: ieee,
      label: device?.friendly_name ?? fromMap?.friendlyName ?? ieee,
      transport: 'zigbee',
      role: roleOf(type, power),
      power,
      online: input.availability(ieee),
      rssi: null,
      // A scanned link wins; without one the device's own last `linkquality` report stands.
      lqi: quality.get(ieee) ?? linkQualityOf(state),
      lastReadAt: lastSeenOf(state?.['last_seen']) ?? fromMap?.lastSeen ?? null,
      vendor: device?.definition?.vendor ?? null,
      model,
      modelId: device?.model_id ?? null,
      description: device?.definition?.description ?? null,
      manufacturer: device?.manufacturer ?? null,
      firmware: device?.software_build_id ?? null,
      imageRef: input.imageRef(model, device?.definition?.icon ?? null),
    })
  }
  for (const [ieee, device] of input.table) push(ieee, device)
  for (const ieee of mapNodes.keys()) if (!seen.has(ieee)) push(ieee, undefined)
  return { network: networkOf(input.bridge), readAt: input.held?.readAt ?? null, nodes, links }
}

/** The mesh does not list this node: a typed refusal, so a UI can tell it from a read failure. */
export class MeshNodeNotFoundError extends Error {
  readonly code = 'node-not-found'
  constructor(readonly nodeKey: string) {
    super(`${nodeKey} is not a node of this Zigbee2MQTT network`)
    this.name = 'MeshNodeNotFoundError'
  }
}

function interviewOf(device: Z2mDevice | undefined): string | null {
  if (device === undefined) return null
  if (device.interview_state != null) return device.interview_state
  if (device.interviewing === true) return 'interviewing'
  if (device.interview_completed === undefined) return null
  return device.interview_completed ? 'completed' : 'incomplete'
}

function deviceEndpointsOf(device: Z2mDevice | undefined): MeshNodeEndpoint[] | null {
  if (device?.endpoints == null) return null
  return Object.entries(device.endpoints).map(([id, ep]) => ({
    id,
    inputClusters: ep.clusters?.input ?? [],
    outputClusters: ep.clusters?.output ?? [],
  }))
}

/**
 * One node's own report, adopted or not: everything comes from `bridge/devices`, the last state
 * and the held map. The radio figures a Zigbee node has no standard way to give stay `null`.
 * A node the mesh does not list is refused.
 */
export function buildDiagnostics(
  ieee: string,
  deviceId: number | null,
  input: MeshInputs,
): MeshNodeDiagnostics {
  const device = input.table.get(ieee)
  const mapNode = input.held?.map.value.nodes.find((n) => n.ieeeAddr === ieee)
  if (device === undefined && mapNode === undefined) throw new MeshNodeNotFoundError(ieee)
  const state = input.stateOf(ieee)
  const type = device?.type ?? mapNode?.type ?? 'unknown'
  const power = powerOf(device, type)
  const model = device?.definition?.model ?? null
  return {
    deviceId,
    nodeKey: ieee,
    readAt: input.held?.readAt ?? null,
    vendor: device?.definition?.vendor ?? device?.manufacturer ?? null,
    product: model ?? device?.model_id ?? null,
    hardwareVersion: null,
    softwareVersion: device?.software_build_id ?? null,
    uptimeS: null,
    rebootCount: null,
    bootReason: null,
    networkFaults: mapNode?.failed ?? null,
    fabrics: null,
    thread: null,
    wifi: null,
    ethernet: null,
    address: ieee,
    networkAddress: device?.network_address ?? mapNode?.networkAddress ?? null,
    model,
    modelId: device?.model_id ?? null,
    description: device?.definition?.description ?? null,
    manufacturer: device?.manufacturer ?? null,
    dateCode: device?.date_code ?? null,
    power,
    powerSource: device?.power_source ?? null,
    interviewState: interviewOf(device),
    supported: device?.supported ?? null,
    endpoints: deviceEndpointsOf(device),
    lastSeenAt: lastSeenOf(state?.['last_seen']) ?? mapNode?.lastSeen ?? null,
    lqi: linkQualityOf(state),
    online: input.availability(ieee),
    imageRef: input.imageRef(model, device?.definition?.icon ?? null),
  }
}

/** What a scan counts: routers and the coordinator are read, end devices are never queried. */
export function scanCounts(map: Z2mNetworkMap): MeshRefreshResult {
  let read = 0
  let failed = 0
  let skipped = 0
  for (const node of map.value.nodes) {
    if (node.type === 'EndDevice') skipped += 1
    else if ((node.failed?.length ?? 0) > 0) failed += 1
    else read += 1
  }
  return { readNodes: read, failedNodes: failed, skippedNodes: skipped }
}

export function parseNetworkMap(data: unknown): Z2mNetworkMap | null {
  const parsed = Z2mNetworkMapSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

/** What the provider reaches the integration through. */
export interface MeshSource {
  inputs(): MeshInputs
  /** Run a scan now; resolves the parsed map, or throws with the reason. */
  scan(): Promise<HeldMap>
  ieeeOf(deviceId: number): string | null
  openJoin(input: MeshOpenJoinInput): Promise<MeshJoinState>
  joinState(): MeshJoinState
  /** Remove the node `ieee` (an address); `null` = this network does not list it. */
  remove(ieee: string, force: boolean, block: boolean): Promise<MeshRemoveNodeResult | null>
}

/** What Zigbee2MQTT supports; every flag is a thing the provider really does. */
export const Z2M_MESH_FEATURES: MeshFeatures = {
  supportsJoin: true,
  supportsRouterJoin: true,
  credentialKinds: [...Z2M_CREDENTIAL_KINDS],
  supportsRemove: true,
  supportsForceRemove: true,
  supportsBlock: true,
  maxJoinDurationS: Z2M_PERMIT_JOIN_MAX_S,
}

export function buildMeshProvider(source: MeshSource): IDeviceMeshProvider {
  const diagnosticsOf = (deviceId: number, nodeKey?: string): MeshNodeDiagnostics => {
    if (nodeKey !== undefined) {
      const inputs = source.inputs()
      return buildDiagnostics(nodeKey, inputs.deviceIdOf(nodeKey), inputs)
    }
    const ieee = source.ieeeOf(deviceId)
    if (ieee === null)
      throw new Error(`device ${deviceId} is not a Zigbee2MQTT node of this network`)
    return buildDiagnostics(ieee, deviceId, source.inputs())
  }
  return {
    getTopology: async () => buildTopology(source.inputs()),
    getNodeDiagnostics: async ({ deviceId, nodeKey }) => diagnosticsOf(deviceId, nodeKey),
    readNow: async ({ deviceId }): Promise<MeshReadNowResult> => {
      const before = diagnosticsOf(deviceId)
      try {
        await source.scan()
        return { readOk: true, error: null, diagnostics: diagnosticsOf(deviceId) }
      } catch (err: unknown) {
        return { readOk: false, error: errMsg(err), diagnostics: before }
      }
    },
    refresh: async (): Promise<MeshRefreshResult> => scanCounts((await source.scan()).map),
    getFeatures: async () => Z2M_MESH_FEATURES,
    openJoin: async (input) => source.openJoin(input),
    getJoinState: async () => source.joinState(),
    removeNode: async ({ nodeKey, force, block }): Promise<MeshRemoveNodeResult> =>
      (await source.remove(nodeKey, force === true, block === true)) ?? {
        removed: false,
        error: `${nodeKey} is not a node of this Zigbee2MQTT network`,
      },
  }
}

/** Never two scans at once for one integration: a second caller joins the one in flight. */
const inFlight = new Map<string, Promise<HeldMap>>()

/** What one integration offers, reading through the process-wide hub (the page and the provider share it). */
export function meshSourceFor(
  hub: Z2mHub,
  integrationId: string,
  now: () => number = Date.now,
  images: Z2mImageCache = z2mImages,
): MeshSource {
  return {
    inputs: () => {
      const session = hub.session(integrationId)
      return {
        table: session?.deviceTable() ?? new Map(),
        held: hub.heldMap(integrationId),
        availability: (ieee) => session?.availabilityOf(ieee) ?? null,
        deviceIdOf: (ieee) => hub.deviceIdOf(integrationId, ieee),
        bridge: session?.bridgeInfo ?? null,
        stateOf: (ieee) => session?.stateOf(ieee) ?? null,
        imageRef: (model, icon) => images.refFor(Z2M_ADDON_ID, model, icon),
      }
    },
    ieeeOf: (deviceId) => hub.ieeeOf(integrationId, deviceId),
    openJoin: async (input) => {
      const session = hub.session(integrationId)
      if (session === null) throw new Error('the Zigbee2MQTT session is not open')
      return requestPermitJoin(
        hub,
        session,
        {
          seconds: input.durationS,
          ...(input.viaDeviceId === undefined ? {} : { viaDeviceId: input.viaDeviceId }),
          ...(input.credential === undefined ? {} : { credential: input.credential }),
        },
        now,
      )
    },
    joinState: () => joinStateOf(hub, hub.session(integrationId), now),
    remove: async (ieee, force, block) => {
      const session = hub.session(integrationId)
      if (session === null) return { removed: false, error: 'the Zigbee2MQTT session is not open' }
      if (session.deviceOf(ieee) === null) return null
      return requestRemove(session, { id: ieee, force, block })
    },
    scan: () => {
      const running = inFlight.get(integrationId)
      if (running !== undefined) return running
      const session = hub.session(integrationId)
      if (session === null) return Promise.reject(new Error('the Zigbee2MQTT session is not open'))
      const scan = session
        .request(
          'bridge/request/networkmap',
          { type: 'raw', routes: false },
          Z2M_MAP_SCAN_TIMEOUT_MS,
        )
        .then((data) => {
          const map = parseNetworkMap(data)
          if (map === null)
            throw new Error('Zigbee2MQTT answered the network map in an unknown shape')
          const held: HeldMap = { readAt: now(), map }
          hub.holdMap(integrationId, held)
          return held
        })
        .finally(() => inFlight.delete(integrationId))
      inFlight.set(integrationId, scan)
      return scan
    },
  }
}

/** The provider of one integration, reading through the process-wide hub. */
export function meshProviderFor(
  hub: Z2mHub,
  integrationId: string,
  now: () => number = Date.now,
  images: Z2mImageCache = z2mImages,
): IDeviceMeshProvider {
  return buildMeshProvider(meshSourceFor(hub, integrationId, now, images))
}
