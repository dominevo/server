import { z } from 'zod'

/**
 * The `unraid` broker kind (planning#966): one Unraid server as an instance of the generic
 * `broker` capability.
 *
 * The cap carries these as `Record<string, unknown>` / `unknown` on the wire; the provider and
 * its consumers parse them with the schemas below at BOTH ends, so the shape is declared once.
 * A reading or a list the server could not answer is `null` (unknown), never 0 and never an
 * empty list (D393). No payload carries the connection or its API key.
 */

/** The broker kind tag. */
export const UNRAID_BROKER_KIND = 'unraid'

/** The keys `getState` serves. */
export const UnraidBrokerStateKeySchema = z.enum([
  'host',
  'array',
  'containers',
  'vms',
  'ups',
  'notifications',
])
export type UnraidBrokerStateKey = z.infer<typeof UnraidBrokerStateKeySchema>

const CpuSchema = z.object({
  percent: z.number().nullable(),
  tempC: z.number().nullable(),
  powerW: z.number().nullable(),
})

/** `host`: the server itself and its live CPU reading. Answered while disconnected too. */
export const UnraidBrokerHostStateSchema = z.object({
  /** The instance's display name. */
  name: z.string(),
  status: z.enum(['connected', 'disconnected', 'connecting', 'error']),
  /** The last poll error, or null. */
  error: z.string().nullable(),
  hostname: z.string().nullable(),
  lanIp: z.string().nullable(),
  machineUuid: z.string().nullable(),
  flashGuid: z.string().nullable(),
  macs: z.array(z.string()).nullable(),
  /** Null while no poll has answered. */
  cpu: CpuSchema.nullable(),
  /** When the last poll answered (epoch ms); null while none has, and while disconnected. */
  polledAt: z.number().nullable(),
})
export type UnraidBrokerHostState = z.infer<typeof UnraidBrokerHostStateSchema>

const ArrayDiskSchema = z.object({
  id: z.string(),
  name: z.string(),
  fsSizeBytes: z.number().nullable(),
  fsUsedBytes: z.number().nullable(),
  fsFreeBytes: z.number().nullable(),
  tempC: z.number().nullable(),
  healthy: z.boolean(),
})

/** `array`: lifecycle state, capacity, parity check and member disks. */
export const UnraidBrokerArrayStateSchema = z.object({
  state: z.enum([
    'STARTED',
    'STOPPED',
    'NEW_ARRAY',
    'RECON_DISK',
    'DISABLE_DISK',
    'SWAP_DSBL',
    'INVALID_EXPANSION',
    'PARITY_NOT_BIGGEST',
    'TOO_MANY_MISSING_DISKS',
    'NEW_DISK_TOO_SMALL',
    'NO_DATA_DISKS',
  ]),
  /** Null when the total is unknown (a stopped array has no capacity to measure). */
  capacityBytes: z
    .object({
      total: z.number(),
      used: z.number().nullable(),
      free: z.number().nullable(),
    })
    .nullable(),
  parityCheck: z.object({ running: z.boolean(), progress: z.number() }).nullable(),
  disks: z.array(ArrayDiskSchema),
  /** When the snapshot this payload was read from was polled (epoch ms). */
  polledAt: z.number(),
})
export type UnraidBrokerArrayState = z.infer<typeof UnraidBrokerArrayStateSchema>

const ContainerSchema = z.object({
  /** The id `container.*` actions take. It changes when the container is updated. */
  id: z.string(),
  name: z.string(),
  state: z.enum(['running', 'paused', 'exited', 'unknown']),
  image: z.string().nullable(),
  autostart: z.boolean().nullable(),
  updateAvailable: z.boolean().nullable(),
  cpuPercent: z.number().nullable(),
  memPercent: z.number().nullable(),
})

/** `containers`: the Docker containers; `items` is null when the list could not be read. */
export const UnraidBrokerContainersStateSchema = z.object({
  items: z.array(ContainerSchema).nullable(),
  /** When the snapshot this payload was read from was polled (epoch ms). */
  polledAt: z.number(),
})
export type UnraidBrokerContainersState = z.infer<typeof UnraidBrokerContainersStateSchema>

const VmSchema = z.object({
  /** The id `vm.*` actions take. */
  id: z.string(),
  name: z.string(),
  state: z.enum(['running', 'paused', 'stopping', 'shut off', 'crashed', 'unknown']),
})

/** `vms`: the virtual machines; `items` is null when the list could not be read. */
export const UnraidBrokerVmsStateSchema = z.object({
  items: z.array(VmSchema).nullable(),
  /** When the snapshot this payload was read from was polled (epoch ms). */
  polledAt: z.number(),
})
export type UnraidBrokerVmsState = z.infer<typeof UnraidBrokerVmsStateSchema>

const UpsSchema = z.object({
  id: z.string(),
  name: z.string(),
  model: z.string().nullable(),
  status: z.string().nullable(),
  chargeLevel: z.number().nullable(),
  estimatedRuntimeS: z.number().nullable(),
  batteryHealth: z.string().nullable(),
  inputVoltage: z.number().nullable(),
  outputVoltage: z.number().nullable(),
  loadPercent: z.number().nullable(),
  nominalPowerW: z.number().nullable(),
  currentPowerW: z.number().nullable(),
})

/** `ups`: the UPS devices; `items` is null when the list could not be read. */
export const UnraidBrokerUpsStateSchema = z.object({
  items: z.array(UpsSchema).nullable(),
  /** When the snapshot this payload was read from was polled (epoch ms). */
  polledAt: z.number(),
})
export type UnraidBrokerUpsState = z.infer<typeof UnraidBrokerUpsStateSchema>

/** `notifications`: active warnings and alerts; `activeCount` is null when the read failed. */
export const UnraidBrokerNotificationsStateSchema = z.object({
  activeCount: z.number().nullable(),
  latest: z
    .object({
      id: z.string(),
      title: z.string(),
      subject: z.string(),
      description: z.string(),
      importance: z.string(),
      timestamp: z.string().nullable(),
    })
    .nullable(),
  /** When the snapshot this payload was read from was polled (epoch ms). */
  polledAt: z.number(),
})
export type UnraidBrokerNotificationsState = z.infer<typeof UnraidBrokerNotificationsStateSchema>

/** Any payload `getState` answers. */
export type UnraidBrokerState =
  | UnraidBrokerHostState
  | UnraidBrokerArrayState
  | UnraidBrokerContainersState
  | UnraidBrokerVmsState
  | UnraidBrokerUpsState
  | UnraidBrokerNotificationsState

/**
 * The topics `subscribe` can watch: each is the `getState` key its messages carry. `host`
 * reports the server going offline or coming back, and a change of its identity.
 */
export const UnraidBrokerWatchTopicSchema = z.enum(['host', 'containers', 'vms', 'array'])
export type UnraidBrokerWatchTopic = z.infer<typeof UnraidBrokerWatchTopicSchema>

/** `subscribe.filter`. */
export const UnraidBrokerSubscribeFilterSchema = z.object({ topic: UnraidBrokerWatchTopicSchema })
export type UnraidBrokerSubscribeFilter = z.infer<typeof UnraidBrokerSubscribeFilterSchema>

/** The topics `publish` serves. Array start/stop and parity are not among them. */
export const UnraidBrokerActionTopicSchema = z.enum([
  'container.start',
  'container.stop',
  'container.pause',
  'container.unpause',
  'vm.start',
  'vm.stop',
  'vm.pause',
  'vm.resume',
  'vm.forceStop',
  'vm.reboot',
])
export type UnraidBrokerActionTopic = z.infer<typeof UnraidBrokerActionTopicSchema>
export const UNRAID_BROKER_ACTION_TOPICS: readonly UnraidBrokerActionTopic[] =
  UnraidBrokerActionTopicSchema.options

/** `publish.target`. */
export const UnraidBrokerPublishTargetSchema = z.object({ topic: UnraidBrokerActionTopicSchema })
export type UnraidBrokerPublishTarget = z.infer<typeof UnraidBrokerPublishTargetSchema>

/** `publish.payload` of every action: the id of the container or VM, as `getState` lists it. */
export const UnraidBrokerActionPayloadSchema = z.object({
  id: z.string().min(1),
})
export type UnraidBrokerActionPayload = z.infer<typeof UnraidBrokerActionPayloadSchema>

/** What a served `publish` answers. */
export const UnraidBrokerPublishResultSchema = z.object({
  topic: UnraidBrokerActionTopicSchema,
  id: z.string(),
})
export type UnraidBrokerPublishResult = z.infer<typeof UnraidBrokerPublishResultSchema>
