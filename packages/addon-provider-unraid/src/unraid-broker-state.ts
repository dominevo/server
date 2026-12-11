/**
 * What `broker.getState({ brokerId, key })` answers for an Unraid server (planning#966): one typed
 * payload per key, derived from the poll snapshot the instance already holds. Pure. A reading or
 * a list the poll could not read is `null` (unknown), never 0 and never an empty list (D393). No
 * payload carries the connection or its API key.
 */
import { z } from 'zod'
import { knownArrayCapacityBytes } from './unraid-array-capacity.js'
import type { UnraidSnapshot } from './unraid-client-contract.js'
import type { UnraidInstanceStatus } from './unraid-integration-manager.js'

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

/** The part of an instance the state is derived from. */
export interface UnraidBrokerStateSource {
  readonly name: string
  readonly status: UnraidInstanceStatus
  readonly error: string | null
  /** Null before the first poll and while disconnected. */
  readonly snapshot: UnraidSnapshot | null
}

function hostState(source: UnraidBrokerStateSource): UnraidBrokerHostState {
  const snapshot = source.snapshot
  const identity = snapshot?.identity
  return {
    name: source.name,
    status: source.status,
    error: source.error,
    hostname: identity?.hostname ?? snapshot?.hostname ?? null,
    lanIp: identity?.lanIp ?? null,
    machineUuid: identity?.machineUuid ?? null,
    flashGuid: identity?.flashGuid ?? null,
    macs: identity?.macs === undefined || identity.macs === null ? null : [...identity.macs],
    cpu: snapshot === null ? null : { ...snapshot.cpu },
  }
}

function arrayState(snapshot: UnraidSnapshot): UnraidBrokerArrayState {
  const array = snapshot.array
  return {
    state: array.state,
    capacityBytes: knownArrayCapacityBytes(array.capacityKb),
    parityCheck: array.parityCheck === null ? null : { ...array.parityCheck },
    disks: array.disks.map((disk) => ({ ...disk })),
  }
}

function listOf<T>(items: readonly T[] | null | undefined): T[] | null {
  return items === null || items === undefined ? null : items.map((item) => ({ ...item }))
}

/**
 * The state of `key`. `host` is answered for every known instance; every other key is `null`
 * while the instance holds no snapshot (never polled, or disconnected).
 */
export function unraidBrokerState(
  key: UnraidBrokerStateKey,
  source: UnraidBrokerStateSource,
): UnraidBrokerState | null {
  if (key === 'host') return hostState(source)
  const snapshot = source.snapshot
  if (snapshot === null) return null
  switch (key) {
    case 'array':
      return arrayState(snapshot)
    case 'containers':
      return { items: listOf(snapshot.dockers) }
    case 'vms':
      return { items: listOf(snapshot.vms) }
    case 'ups':
      return { items: listOf(snapshot.ups) }
    case 'notifications':
      return {
        activeCount: snapshot.notifications?.activeCount ?? null,
        latest:
          snapshot.notifications?.latest === undefined || snapshot.notifications.latest === null
            ? null
            : { ...snapshot.notifications.latest },
      }
  }
}

/** The topics `subscribe` can watch: each is the `getState` key it reports. */
export const UnraidBrokerWatchTopicSchema = z.enum(['containers', 'vms', 'array'])
export type UnraidBrokerWatchTopic = z.infer<typeof UnraidBrokerWatchTopicSchema>

/**
 * What a subscription compares between two polls. The live samples (a container's CPU and
 * memory, a disk's temperature) move on every poll and are left out: a sample is not a change.
 */
export function unraidBrokerChangeSignature(
  topic: UnraidBrokerWatchTopic,
  source: UnraidBrokerStateSource,
): string | null {
  const snapshot = source.snapshot
  if (snapshot === null) return null
  switch (topic) {
    case 'containers':
      return JSON.stringify(
        snapshot.dockers?.map((c) => [
          c.id,
          c.name,
          c.state,
          c.image,
          c.autostart,
          c.updateAvailable,
        ]) ?? null,
      )
    case 'vms':
      return JSON.stringify(snapshot.vms?.map((vm) => [vm.id, vm.name, vm.state]) ?? null)
    case 'array':
      return JSON.stringify([
        snapshot.array.state,
        snapshot.array.capacityKb,
        snapshot.array.parityCheck,
        snapshot.array.disks.map((d) => [
          d.id,
          d.name,
          d.fsSizeBytes,
          d.fsUsedBytes,
          d.fsFreeBytes,
          d.healthy,
        ]),
      ])
  }
}
