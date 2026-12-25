/**
 * The whole house as it is now, for the widgets the hub works out (planning#765). One read serves
 * everybody who asks at that moment, and it is taken BEFORE anybody's rights: it never leaves the
 * hub, and `resolve-widgets` filters every answer for the one who asked.
 *
 * A caller never gets a house older than their question. The browsers ask because something just
 * changed, so handing them the read of half a second ago would leave them with what was. Whoever
 * asks while a read is running waits for the next one, and reads start at least a second apart.
 *
 * What the house is made of (its devices, their rooms and capabilities) costs most of a read and
 * hardly ever changes: it is held for some seconds. How its devices are, whether they are reachable
 * included, is read every time.
 */
import {
  type Area,
  type DeviceRule,
  judgeRule,
  type RoomParents,
  type RuleDevice,
  type RuleMember,
} from '@dominevo/types'
import type {
  DeviceListPort,
  DeviceManagerPort,
  SectionDevice,
} from '../camera-controls/linked-set.js'

/** Whoever asks within this of each other shares a read: one change reaches every page at once. */
export const GATHER_MS = 25
export const SNAPSHOT_EVERY_MS = 1_000
export const HOUSE_HELD_MS = 10_000

type Slice = Readonly<Record<string, unknown>>

/** The slice of `device-state` this reads: the effective state of every device, from memory. */
export interface DeviceStatesPort {
  getAllSnapshots(
    input: Readonly<Record<string, never>>,
  ): Promise<Readonly<Record<string, Readonly<Record<string, Slice>>>>>
}

export interface FleetSnapshot {
  /** Listed devices only: one that is disabled or hidden by the operator is in no list. */
  readonly devices: ReadonlyMap<number, SectionDevice>
  /** The name of the room a device is in. */
  readonly roomOf: (deviceId: number) => string | null
  readonly bound: (deviceId: number) => ReadonlySet<string>
  /** `null` when the device has no state of it, or is not reachable (a battery keeps its last level). */
  readonly slice: (deviceId: number, cap: string) => Slice | null
  /** Every device a rule is about, each rule judged once however many people ask. */
  readonly judged: (rule: DeviceRule) => readonly RuleMember[]
}

export interface FleetPorts {
  readonly deviceList: () => DeviceListPort | null
  readonly deviceManager: () => DeviceManagerPort
  readonly deviceStates: () => DeviceStatesPort | null
}

const NO_CAPS: ReadonlySet<string> = new Set()

function present<T>(port: T | null, name: string): T {
  if (port === null) throw new Error(`${name} is not available`)
  return port
}

/** The room of a device: its own, else the one of the device it is folded under. */
function roomsOf(devices: ReadonlyMap<number, SectionDevice>): (d: SectionDevice) => string | null {
  return (d) => {
    if (d.areaId != null) return d.areaId
    return d.groupParentId == null ? null : (devices.get(d.groupParentId)?.areaId ?? null)
  }
}

/** What the house is made of. */
interface House {
  readonly devices: ReadonlyMap<number, SectionDevice>
  readonly areas: readonly Area[]
  readonly caps: ReadonlyMap<number, ReadonlySet<string>>
}

async function readHouse(ports: FleetPorts): Promise<House> {
  const list = present(ports.deviceList(), 'device-manager')
  const [all, areas] = await Promise.all([list.listAll({ projection: 'slim' }), list.listAreas()])
  const devices = new Map(
    all.filter((d) => !d.disabled && d.display?.hidden !== true).map((d) => [d.id, d]),
  )
  const bindings = await ports.deviceManager().getBindingsBatch({ deviceIds: [...devices.keys()] })
  const caps = new Map(
    bindings.map((row) => [row.deviceId, new Set(row.entries.map(({ capName }) => capName))]),
  )
  return { devices, areas, caps }
}

/**
 * Reads the house as it is now. Throws when a source cannot be read: "not read" must never look like
 * "nothing". A read of the house that failed is not held.
 */
export function fleetReader(
  ports: FleetPorts,
  now: () => number,
  heldMs: number = HOUSE_HELD_MS,
): () => Promise<FleetSnapshot> {
  let held: { readonly at: number; readonly house: House } | null = null
  const houseNow = async (): Promise<House> => {
    const at = now()
    if (held !== null && at - held.at < heldMs) return held.house
    const house = await readHouse(ports)
    held = { at, house }
    return house
  }
  return async () => {
    const states = present(ports.deviceStates(), 'device-state')
    const [house, slices] = await Promise.all([houseNow(), states.getAllSnapshots({})])
    return fleetOf(house, slices)
  }
}

function fleetOf(
  { devices, areas, caps }: House,
  slices: Readonly<Record<string, Readonly<Record<string, Slice>>>>,
): FleetSnapshot {
  const parents: RoomParents = new Map(areas.map(({ id, parentId }) => [id, parentId ?? null]))
  const names = new Map(areas.map(({ id, name }) => [id, name]))
  const roomOf = roomsOf(devices)
  const stateOf = (deviceId: number, cap: string): Slice | null =>
    slices[String(deviceId)]?.[cap] ?? null
  const bound = (deviceId: number): ReadonlySet<string> => caps.get(deviceId) ?? NO_CAPS
  // The house may be some seconds old, its state is not: what the device says of itself comes first.
  const isOnline = (d: SectionDevice): boolean => {
    const told = stateOf(d.id, 'device-status')?.['online']
    return typeof told === 'boolean' ? told : d.online === true
  }
  const ruled = [...devices.values()].map(
    (d): RuleDevice => ({
      id: d.id,
      type: d.type ?? '',
      areaId: roomOf(d),
      online: isOnline(d),
      parentId: d.groupParentId,
      caps: bound(d.id),
      slice: (cap) => stateOf(d.id, cap),
    }),
  )
  const rules = new Map<string, readonly RuleMember[]>()
  return {
    devices,
    roomOf: (deviceId) => {
      const device = devices.get(deviceId)
      return names.get((device && roomOf(device)) ?? '') ?? null
    },
    bound,
    slice: (deviceId, cap) => {
      const device = devices.get(deviceId)
      if (device === undefined) return null
      return cap === 'battery' || isOnline(device) ? stateOf(deviceId, cap) : null
    },
    judged: (rule) => {
      const key = JSON.stringify([rule.kind, rule.test, rule.rooms?.mode, rule.rooms?.ids])
      const members = rules.get(key) ?? judgeRule(rule, ruled, parents)
      rules.set(key, members)
      return members
    },
  }
}

export interface SharedReadClock {
  readonly now: () => number
  readonly wait: (ms: number) => Promise<void>
}

/** `read` shared by everybody who asks before it starts; two starts are `everyMs` apart. */
export function sharedRead<T>(
  read: () => Promise<T>,
  clock: SharedReadClock,
  everyMs: number = SNAPSHOT_EVERY_MS,
): () => Promise<T> {
  let gathering: Promise<T> | null = null
  let lastStart = Number.NEGATIVE_INFINITY
  return () => {
    if (gathering !== null) return gathering
    const next = (async (): Promise<T> => {
      await clock.wait(Math.max(GATHER_MS, lastStart + everyMs - clock.now()))
      gathering = null
      lastStart = clock.now()
      return read()
    })()
    gathering = next
    return next
  }
}
