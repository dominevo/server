/**
 * What `broker.getState({ brokerId, key })` answers for an Unraid server (planning#966): one typed
 * payload per key, derived from the poll snapshot the instance already holds. Pure. The payload
 * shapes are declared in `@dominevo/types` (`brokers/unraid.ts`), where a consumer reads them.
 * Every payload carries `polledAt`, so a reader can tell how old the answer is (D224).
 */
import type {
  UnraidBrokerArrayState,
  UnraidBrokerHostState,
  UnraidBrokerState,
  UnraidBrokerStateKey,
  UnraidBrokerWatchTopic,
} from '@dominevo/types'
import { knownArrayCapacityBytes } from './unraid-array-capacity.js'
import type { UnraidSnapshot } from './unraid-client-contract.js'
import type { UnraidInstanceStatus } from './unraid-integration-manager.js'

/** The part of an instance the state is derived from. */
export interface UnraidBrokerStateSource {
  readonly name: string
  readonly status: UnraidInstanceStatus
  readonly error: string | null
  /** Null before the first poll and while disconnected. */
  readonly snapshot: UnraidSnapshot | null
  /** When that snapshot was read (epoch ms); null with no snapshot. */
  readonly polledAt: number | null
}

/** A source that holds a snapshot, and so the time it was read. */
interface PolledSnapshot {
  readonly snapshot: UnraidSnapshot
  readonly polledAt: number
}

function polledOf(source: UnraidBrokerStateSource): PolledSnapshot | null {
  if (source.snapshot === null || source.polledAt === null) return null
  return { snapshot: source.snapshot, polledAt: source.polledAt }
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
    polledAt: snapshot === null ? null : source.polledAt,
  }
}

function arrayState({ snapshot, polledAt }: PolledSnapshot): UnraidBrokerArrayState {
  const array = snapshot.array
  return {
    state: array.state,
    capacityBytes: knownArrayCapacityBytes(array.capacityKb),
    parityCheck: array.parityCheck === null ? null : { ...array.parityCheck },
    disks: array.disks.map((disk) => ({ ...disk })),
    polledAt,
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
  const polled = polledOf(source)
  if (polled === null) return null
  const { snapshot, polledAt } = polled
  switch (key) {
    case 'array':
      return arrayState(polled)
    case 'containers':
      return { items: listOf(snapshot.dockers), polledAt }
    case 'vms':
      return { items: listOf(snapshot.vms), polledAt }
    case 'ups':
      return { items: listOf(snapshot.ups), polledAt }
    case 'notifications':
      return {
        polledAt,
        activeCount: snapshot.notifications?.activeCount ?? null,
        latest:
          snapshot.notifications?.latest === undefined || snapshot.notifications.latest === null
            ? null
            : { ...snapshot.notifications.latest },
      }
  }
}

/**
 * What a subscription compares between two polls. The live samples (the CPU reading, a
 * container's CPU and memory, a disk's temperature) and the poll time move on every poll and
 * are left out: a sample is not a change. `host` always has a signature, so going offline and
 * coming back are changes; every other topic is `null` (unknown) without a snapshot.
 */
export function unraidBrokerChangeSignature(
  topic: UnraidBrokerWatchTopic,
  source: UnraidBrokerStateSource,
): string | null {
  if (topic === 'host') {
    const host = hostState(source)
    return JSON.stringify([
      host.name,
      host.status,
      host.hostname,
      host.lanIp,
      host.machineUuid,
      host.flashGuid,
      host.macs,
    ])
  }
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
