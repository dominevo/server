import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { t } from '../device/cap-vocabulary/l10n.js'

/**
 * device-mesh — the radio / IP mesh a family of IoT devices lives on (a Matter
 * fabric over Thread or Wi-Fi today, a Zigbee network later).
 *
 * Not `mesh-network`: that one is the host VPN mesh (Tailscale). This one
 * describes how DEVICES reach each other and the hub — who routes for whom, how
 * strong each link is, what each node reports about itself.
 *
 * Device-native on purpose: a provider registers it on the devices it owns (a
 * Matter node container), so a per-device widget bound to the cap appears only
 * on devices that have a provider, and the framework derives the section from
 * the binding. Every method therefore names a `deviceId`: the topology call is
 * "the mesh this device sits in", and any device of the mesh answers it.
 *
 * Nothing is ever `0` for "could not read" (D393): a field the node did not
 * report, a cluster it does not carry and a read that failed are all `null`.
 * A battery-powered node is never read unasked — its figures come from what its
 * subscription already delivered, or from `readNow`.
 */

export const MeshTransportSchema = z.enum(['thread', 'wifi', 'ethernet', 'zigbee', 'unknown'])
export type MeshTransport = z.infer<typeof MeshTransportSchema>

export const MeshRoleSchema = z.enum([
  'border-router',
  'router',
  'end-device',
  'sleepy-end-device',
  'coordinator',
  'unknown',
])
export type MeshRole = z.infer<typeof MeshRoleSchema>

export const MeshPowerSchema = z.enum(['mains', 'battery', 'unknown'])
export type MeshPower = z.infer<typeof MeshPowerSchema>

export const MeshNodeSchema = z.object({
  /** The Dominevo device of the node, `null` for a peer this provider did not commission. */
  deviceId: z.number().int().nonnegative().nullable(),
  /** Stable key within the provider; the endpoint of every link names one. */
  nodeKey: z.string().min(1),
  label: z.string(),
  transport: MeshTransportSchema,
  role: MeshRoleSchema,
  power: MeshPowerSchema,
  /** Whether the node answers; `null` = the provider does not know (never defaulted to online, D393). */
  online: z.boolean().nullable(),
  /** Signal strength in dBm; `null` = unknown. */
  rssi: z.number().nullable(),
  /** Link quality 0..255 (Thread) or provider scale; `null` = unknown. */
  lqi: z.number().nullable(),
  /** Ms epoch of the last time something about this node was read; `null` = never. */
  lastReadAt: z.number().nullable(),
  /**
   * `MeshNetworkInfo.id` of the network this node sits in, when the provider knows
   * it per node (one answer may span several networks); absent / `null` = the
   * topology's own `network`.
   */
  networkId: z.string().nullable().optional(),
  /** Manufacturer / vendor name as the server's device table knows it; absent / `null` = not reported. */
  vendor: z.string().nullable().optional(),
  /** Product model (e.g. `TS011F`); absent / `null` = not reported. */
  model: z.string().nullable().optional(),
  /** The device's own model id as it reports it (Zigbee `modelID`); absent / `null` = not reported. */
  modelId: z.string().nullable().optional(),
  /** Short product description; absent / `null` = not reported. */
  description: z.string().nullable().optional(),
  /** The manufacturer string the device reports about itself; absent / `null` = not reported. */
  manufacturer: z.string().nullable().optional(),
  /** Firmware / software build the node reports; absent / `null` = not reported. */
  firmware: z.string().nullable().optional(),
  /**
   * A hub-relative URL of the node's product picture (e.g. `/addon/<id>/<prefix>/<key>.png`),
   * served by the provider from its own cache with the browser's session cookie; never base64 and
   * never an external site. `null` / absent = no picture (yet): a download is retried later.
   */
  imageRef: z.string().nullable().optional(),
})
export type MeshNode = z.infer<typeof MeshNodeSchema>

export const MeshLinkKindSchema = z.enum(['neighbor', 'route'])

export const MeshLinkSchema = z.object({
  /** `nodeKey` of the node that reported the link. */
  from: z.string().min(1),
  /** `nodeKey` of the peer. */
  to: z.string().min(1),
  kind: MeshLinkKindSchema,
  lqi: z.number().nullable(),
  rssi: z.number().nullable(),
})
export type MeshLink = z.infer<typeof MeshLinkSchema>

/** What a provider really reports today (a Matter fabric spans thread, wifi and ethernet; a Zigbee2MQTT network is zigbee). */
export const MeshTechnologySchema = z.enum(['thread', 'wifi', 'ethernet', 'zigbee'])
export type MeshTechnology = z.infer<typeof MeshTechnologySchema>

/** The network a topology answer describes. Every field a provider did not read is `null`, never invented. */
export const MeshNetworkInfoSchema = z.object({
  /** Stable: the Thread extended PAN id (hex) when known, else a provider-scoped id. Two answers with one id are one network. */
  id: z.string().min(1),
  /** The network's own name (Thread `NetworkName`); `null` = not read. */
  name: z.string().nullable(),
  technology: MeshTechnologySchema,
  channel: z.number().int().nullable(),
  panId: z.number().int().nullable(),
})
export type MeshNetworkInfo = z.infer<typeof MeshNetworkInfoSchema>

export const MeshTopologySchema = z.object({
  /** The dominant network of these nodes (see each node's `networkId` for the others); `null` = a provider that does not say (or nothing read yet). */
  network: MeshNetworkInfoSchema.nullable(),
  /** Ms epoch of the newest read behind this answer; `null` = nothing read yet. */
  readAt: z.number().nullable(),
  nodes: z.array(MeshNodeSchema),
  links: z.array(MeshLinkSchema),
})
export type MeshTopology = z.infer<typeof MeshTopologySchema>

export const MeshFabricSchema = z.object({
  fabricIndex: z.number().int().nonnegative(),
  label: z.string().nullable(),
  vendorId: z.number().int().nonnegative().nullable(),
})
export type MeshFabric = z.infer<typeof MeshFabricSchema>

export const MeshThreadNeighborSchema = z.object({
  /** 16 hex digits. */
  extAddress: z.string(),
  rloc16: z.number().int().nullable(),
  lqi: z.number().nullable(),
  averageRssi: z.number().nullable(),
  lastRssi: z.number().nullable(),
  ageS: z.number().nullable(),
  isChild: z.boolean().nullable(),
  fullThreadDevice: z.boolean().nullable(),
})
export type MeshThreadNeighbor = z.infer<typeof MeshThreadNeighborSchema>

export const MeshThreadRouteSchema = z.object({
  extAddress: z.string(),
  rloc16: z.number().int().nullable(),
  routerId: z.number().int().nullable(),
  nextHop: z.number().int().nullable(),
  pathCost: z.number().nullable(),
  lqiIn: z.number().nullable(),
  lqiOut: z.number().nullable(),
  linkEstablished: z.boolean().nullable(),
})
export type MeshThreadRoute = z.infer<typeof MeshThreadRouteSchema>

export const MeshThreadDiagnosticsSchema = z.object({
  /** Raw Thread routing role name, e.g. `router`, `end-device`, `sleepy-end-device`, `leader`. */
  role: z.string().nullable(),
  /** Not a Thread diagnostics attribute: derived from the peers' tables; `null` = no peer lists this node. */
  rloc16: z.number().int().nullable(),
  channel: z.number().int().nullable(),
  panId: z.number().int().nullable(),
  extPanId: z.string().nullable(),
  partitionId: z.number().int().nullable(),
  neighbors: z.array(MeshThreadNeighborSchema).nullable(),
  routes: z.array(MeshThreadRouteSchema).nullable(),
})

export const MeshWifiDiagnosticsSchema = z.object({
  bssid: z.string().nullable(),
  rssi: z.number().nullable(),
  channel: z.number().int().nullable(),
  security: z.string().nullable(),
})

export const MeshEthernetDiagnosticsSchema = z.object({
  phyRateMbps: z.number().nullable(),
  fullDuplex: z.boolean().nullable(),
  carrierDetect: z.boolean().nullable(),
})

/** One endpoint of a node and the clusters it serves (`input`) and uses (`output`). */
export const MeshNodeEndpointSchema = z.object({
  id: z.string(),
  inputClusters: z.array(z.string()),
  outputClusters: z.array(z.string()),
})
export type MeshNodeEndpoint = z.infer<typeof MeshNodeEndpointSchema>

export const MeshNodeDiagnosticsSchema = z.object({
  /** The Dominevo device of the node; `null` for a mesh-only node nobody adopted. */
  deviceId: z.number().int().nonnegative().nullable(),
  /** `MeshNode.nodeKey` the answer is about; absent from a provider that does not address nodes. */
  nodeKey: z.string().min(1).optional(),
  /** Ms epoch of the newest read behind this answer; `null` = never read. */
  readAt: z.number().nullable(),
  vendor: z.string().nullable(),
  product: z.string().nullable(),
  hardwareVersion: z.string().nullable(),
  softwareVersion: z.string().nullable(),
  uptimeS: z.number().nullable(),
  rebootCount: z.number().nullable(),
  bootReason: z.string().nullable(),
  /** Active network faults; `null` = not reported, `[]` = reported and none. */
  networkFaults: z.array(z.string()).nullable(),
  /** Fabrics the node is on (multi-admin); `null` = not reported. */
  fabrics: z.array(MeshFabricSchema).nullable(),
  thread: MeshThreadDiagnosticsSchema.nullable(),
  wifi: MeshWifiDiagnosticsSchema.nullable(),
  ethernet: MeshEthernetDiagnosticsSchema.nullable(),
  /**
   * The fields below are optional on the wire: a provider that cannot report one leaves it out,
   * and a reporting provider that does not know a value says `null` (never a default, D393).
   */
  /** The node's hardware address (Zigbee `ieee_address`). */
  address: z.string().nullable().optional(),
  /** The node's short network address; not stable across rejoins. */
  networkAddress: z.number().int().nullable().optional(),
  model: z.string().nullable().optional(),
  modelId: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  manufacturer: z.string().nullable().optional(),
  /** Firmware build date code, as the node reports it. */
  dateCode: z.string().nullable().optional(),
  power: MeshPowerSchema.nullable().optional(),
  /** The server's raw power source string (e.g. `Mains (single phase)`). */
  powerSource: z.string().nullable().optional(),
  /** Raw interview state (`SUCCESSFUL`, `FAILED`, …) or `completed` / `incomplete` / `interviewing`; `null` = not reported. */
  interviewState: z.string().nullable().optional(),
  /** Whether the server has a definition for this model; `null` = not reported. */
  supported: z.boolean().nullable().optional(),
  /** Endpoints and their clusters; `null` = the server did not list them, `[]` = none. */
  endpoints: z.array(MeshNodeEndpointSchema).nullable().optional(),
  /** Ms epoch of the node's last message; `null` = never seen / not reported. */
  lastSeenAt: z.number().nullable().optional(),
  lqi: z.number().nullable().optional(),
  /** `null` = availability unknown. */
  online: z.boolean().nullable().optional(),
  /** Hub-relative picture URL (see `MeshNode.imageRef`). */
  imageRef: z.string().nullable().optional(),
})
export type MeshNodeDiagnostics = z.infer<typeof MeshNodeDiagnosticsSchema>

const DeviceInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
})

export const MeshNodeDiagnosticsInputSchema = z.object({
  /** Any device of the mesh (its gateway / host answers for the whole mesh). */
  deviceId: z.number().int().nonnegative(),
  /**
   * `MeshNode.nodeKey` of the node to describe, adopted or not. Absent = the node of `deviceId`
   * itself. A key the mesh does not list is refused, never answered with an empty report.
   */
  nodeKey: z.string().min(1).optional(),
})
export type MeshNodeDiagnosticsInput = z.infer<typeof MeshNodeDiagnosticsInputSchema>

export const MeshReadNowResultSchema = z.object({
  /** False when the read failed; the diagnostics then carry what was known before. */
  readOk: z.boolean(),
  error: z.string().nullable(),
  diagnostics: MeshNodeDiagnosticsSchema,
})
export type MeshReadNowResult = z.infer<typeof MeshReadNowResultSchema>

export const MeshRefreshResultSchema = z.object({
  /** Mains-powered nodes read successfully. */
  readNodes: z.number().int().nonnegative(),
  /** Mains-powered nodes whose read failed. */
  failedNodes: z.number().int().nonnegative(),
  /** Nodes not read: battery-powered, power unknown, or offline. */
  skippedNodes: z.number().int().nonnegative(),
})
export type MeshRefreshResult = z.infer<typeof MeshRefreshResultSchema>

/** A secret the joining device is paired with; what each provider takes is in `credentialKinds`. */
export const MeshJoinCredentialKindSchema = z.enum([
  'install-code',
  'pairing-code',
  'aes-key',
  'pskd',
])
export type MeshJoinCredentialKind = z.infer<typeof MeshJoinCredentialKindSchema>

export const MeshJoinCredentialSchema = z.object({
  kind: MeshJoinCredentialKindSchema,
  /** A secret by type: used once to open the join window, never logged, never echoed back. */
  value: z.string().min(1).meta({ secret: true }),
})
export type MeshJoinCredential = z.infer<typeof MeshJoinCredentialSchema>

export const MeshOpenJoinInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
  /** Seconds the mesh accepts new nodes; `0` closes it. The provider caps it at `maxJoinDurationS`. */
  durationS: z.number().int().nonnegative(),
  /** Let the node join through this router instead of any (only when `supportsRouterJoin`). */
  viaDeviceId: z.number().int().nonnegative().optional(),
  credential: MeshJoinCredentialSchema.optional(),
})
export type MeshOpenJoinInput = z.infer<typeof MeshOpenJoinInputSchema>

export const MeshJoinStateSchema = z.object({
  open: z.boolean(),
  /** Ms epoch the window closes by itself; `null` = closed, or the server did not say. */
  closesAt: z.number().nullable(),
  /** Dominevo device of the router the window is bound to; `null` = any router (or unknown). */
  via: z.number().int().nonnegative().nullable(),
  supportsRouterJoin: z.boolean(),
})
export type MeshJoinState = z.infer<typeof MeshJoinStateSchema>

export const MeshRemoveNodeInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
  /** `MeshNode.nodeKey` of the node to remove from the mesh. */
  nodeKey: z.string().min(1),
  /** Remove it although it does not answer. */
  force: z.boolean().optional(),
  /** Keep it from joining again (only when the provider can). */
  block: z.boolean().optional(),
})
export const MeshRemoveNodeResultSchema = z.object({
  removed: z.boolean(),
  error: z.string().optional(),
})
export type MeshRemoveNodeResult = z.infer<typeof MeshRemoveNodeResultSchema>

/** What this provider can do, so a UI offers only that. Honest per provider. */
export const MeshFeaturesSchema = z.object({
  supportsJoin: z.boolean(),
  supportsRouterJoin: z.boolean(),
  credentialKinds: z.array(MeshJoinCredentialKindSchema),
  supportsRemove: z.boolean(),
  supportsForceRemove: z.boolean(),
  supportsBlock: z.boolean(),
  /** Longest join window the provider accepts; `null` when it has no join. */
  maxJoinDurationS: z.number().int().positive().nullable(),
})
export type MeshFeatures = z.infer<typeof MeshFeaturesSchema>

export const MeshJoinStageSchema = z.enum(['announced', 'interviewing', 'ready', 'failed', 'left'])
export type MeshJoinStage = z.infer<typeof MeshJoinStageSchema>

/** One step of a node joining or leaving; fed by the provider's own join / interview events. */
export const MeshJoinProgressSchema = z.object({
  /** The mesh the node sits in: the provider's id of the network (an integration id). */
  meshId: z.string().min(1),
  nodeKey: z.string().min(1),
  /** The Dominevo device of the node once it has one. */
  deviceId: z.number().int().nonnegative().nullable(),
  stage: MeshJoinStageSchema,
  label: z.string(),
  error: z.string().optional(),
})
export type MeshJoinProgress = z.infer<typeof MeshJoinProgressSchema>

/** A mesh scan walks every router and can take minutes; providers bound their own scan below this. */
export const MESH_SCAN_TIMEOUT_MS = 4 * 60_000

const NOT_EXPORTED = 'network diagnostics are an admin tool, not an ecosystem entity'

export const deviceMeshCapability = {
  name: 'device-mesh',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceConfig: {
    // The summary of where the device sits in its mesh, on its own device tab; the
    // widget reads through the cap and only its "Read now" button writes.
    ui: {
      kind: 'widget',
      widgetId: 'host/device-mesh',
      tab: 'network',
      topTab: true,
      label: 'Mesh network',
      order: 20,
    },
  },
  methods: {
    /** The mesh the device sits in: nodes and the links between them, from what is already held. */
    getTopology: method(DeviceInputSchema, MeshTopologySchema, {
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
    /** One node's own report: identity, uptime, faults, fabrics and its radio's figures; `nodeKey` addresses any node of the mesh. */
    getNodeDiagnostics: method(MeshNodeDiagnosticsInputSchema, MeshNodeDiagnosticsSchema, {
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
    /** Read that one node now, battery nodes included (an explicit ask). */
    readNow: method(DeviceInputSchema, MeshReadNowResultSchema, {
      kind: 'mutation',
      timeoutMs: MESH_SCAN_TIMEOUT_MS,
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
    /** Re-read the mains-powered nodes of the mesh; battery nodes are never touched. */
    refresh: method(DeviceInputSchema, MeshRefreshResultSchema, {
      kind: 'mutation',
      timeoutMs: MESH_SCAN_TIMEOUT_MS,
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
    /** What this provider supports: join, router join, credential kinds, remove. */
    getFeatures: method(DeviceInputSchema, MeshFeaturesSchema, {
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
    /** Open (or, with `durationS` 0, close) the mesh for new nodes. Refused where the provider cannot join. */
    openJoin: method(MeshOpenJoinInputSchema, MeshJoinStateSchema, {
      kind: 'mutation',
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
    /** Whether the mesh accepts new nodes right now, and until when. */
    getJoinState: method(DeviceInputSchema, MeshJoinStateSchema, {
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
    /** Remove one node from the mesh; `removed: false` carries the reason, never a fake success. */
    removeNode: method(MeshRemoveNodeInputSchema, MeshRemoveNodeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      notOperatorFacing: NOT_EXPORTED,
    }),
  },
  events: {
    onJoinProgress: {
      data: MeshJoinProgressSchema,
      notOperatorFacing: 'a progress feed for the mesh page; nothing an automation reacts to',
    },
  },
  vocabulary: { noun: t('Device mesh', 'Mesh dei dispositivi'), order: 3248 },
} as const satisfies CapabilityDefinition

export type IDeviceMeshProvider = InferProvider<typeof deviceMeshCapability>
