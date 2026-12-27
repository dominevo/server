/**
 * The whole house as it is now, for the widgets the hub works out (planning#765). One read serves
 * everybody who asks at that moment, and it is taken BEFORE anybody's rights: it never leaves the
 * hub, and what is taken from another device (the room of the one a device is folded under) is given
 * only to who sees that device too.
 *
 * What the house is made of (its devices, their rooms and capabilities, what they offer) costs most
 * of a read and hardly ever changes: it is held for `HOUSE_HELD_MS` from the end of its read. How its
 * devices are, whether they are reachable included, is read every time.
 */
import {
  type Area,
  type DeviceRule,
  type IScopedLogger,
  judgeRule,
  membersSeenBy,
  type RoomParents,
  type RuleDevice,
  type RuleMember,
} from '@dominevo/types'
import type {
  DeviceListPort,
  DeviceManagerPort,
  SectionDevice,
} from '../camera-controls/linked-set.js'
import { houseFacts, type HouseFacts } from './device-facts.js'
import { READ_TIMEOUT_MS, type SharedReadClock } from './shared-read.js'

export const HOUSE_HELD_MS = 10_000
/**
 * For a read nobody waited the end of. A page asks every 30 s: held for less, on a hub that is always
 * this slow, no page would ever get an answer.
 */
export const SLOW_HOUSE_HELD_MS = 40_000

type Slice = Readonly<Record<string, unknown>>
type Sees = (deviceId: number) => boolean

/** The slice of `device-state` this reads: the effective state of every device, from memory. */
export interface DeviceStatesPort {
  getAllSnapshots(
    input: Readonly<Record<string, never>>,
  ): Promise<Readonly<Record<string, Readonly<Record<string, Slice>>>>>
}

export interface FleetSnapshot extends HouseFacts {
  /** Listed devices only: one that is disabled or hidden by the operator is in no list. */
  readonly devices: ReadonlyMap<number, SectionDevice>
  /**
   * The name of the room a device is in, for who sees `sees`: its own, else the one of the device it
   * is folded under, when they see that one too.
   */
  readonly roomOf: (deviceId: number, sees: Sees) => string | null
  readonly bound: (deviceId: number) => ReadonlySet<string>
  /** `null` when the device has no state of it, or is not reachable (a battery keeps its last level). */
  readonly slice: (deviceId: number, cap: string) => Slice | null
  /** The last state the device left, reachable or not; `null` = it left none. */
  readonly lastState: (deviceId: number, cap: string) => Slice | null
  /** The devices of a rule for who sees `sees`; it is judged once however many people ask. */
  readonly membersOf: (rule: DeviceRule, sees: Sees) => readonly RuleMember[]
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

/** What the house is made of. */
interface House {
  readonly devices: ReadonlyMap<number, SectionDevice>
  readonly areas: readonly Area[]
  readonly caps: ReadonlyMap<number, ReadonlySet<string>>
  readonly facts: HouseFacts
}

async function readHouse(
  ports: FleetPorts,
  logger: IScopedLogger,
  clock: SharedReadClock,
): Promise<House> {
  const list = present(ports.deviceList(), 'device-manager')
  const [all, areas] = await Promise.all([list.listAll({ projection: 'slim' }), list.listAreas()])
  const devices = new Map(
    all.filter((d) => !d.disabled && d.display?.hidden !== true).map((d) => [d.id, d]),
  )
  const manager = ports.deviceManager()
  const bindings = await manager.getBindingsBatch({ deviceIds: [...devices.keys()] })
  const caps = new Map(
    bindings.map((row) => [row.deviceId, new Set(row.entries.map(({ capName }) => capName))]),
  )
  return { devices, areas, caps, facts: houseFacts(manager, logger, clock) }
}

/**
 * Reads the house as it is now. Throws when a source cannot be read: "not read" must never look like
 * "nothing". A read of the house that failed is not held.
 */
export function fleetReader(
  ports: FleetPorts,
  logger: IScopedLogger,
  clock: SharedReadClock,
): () => Promise<FleetSnapshot> {
  /** `at`: when its read started, which is how old it is. */
  let held: { readonly at: number; readonly until: number; readonly house: House } | null = null
  const houseNow = async (): Promise<House> => {
    const at = clock.now()
    if (held !== null && at < held.until) return held.house
    const house = await readHouse(ports, logger, clock)
    const ended = clock.now()
    const heldMs = ended - at < READ_TIMEOUT_MS ? HOUSE_HELD_MS : SLOW_HOUSE_HELD_MS
    // One that was given up may still end, after a newer one.
    if (held === null || held.at <= at) held = { at, until: ended + heldMs, house }
    return house
  }
  return async () => {
    const states = present(ports.deviceStates(), 'device-state')
    const [house, slices] = await Promise.all([houseNow(), states.getAllSnapshots({})])
    return fleetOf(house, slices)
  }
}

function fleetOf(
  { devices, areas, caps, facts }: House,
  slices: Readonly<Record<string, Readonly<Record<string, Slice>>>>,
): FleetSnapshot {
  const parents: RoomParents = new Map(areas.map(({ id, parentId }) => [id, parentId ?? null]))
  const names = new Map(areas.map(({ id, name }) => [id, name]))
  const areaOf = (deviceId: number, sees: Sees): string | null => {
    const device = devices.get(deviceId)
    if (device?.areaId != null) return device.areaId
    const parent = device?.groupParentId
    return parent == null || !sees(parent) ? null : (devices.get(parent)?.areaId ?? null)
  }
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
      online: isOnline(d),
      parentId: d.groupParentId,
      caps: bound(d.id),
      slice: (cap) => stateOf(d.id, cap),
    }),
  )
  const rules = new Map<string, readonly RuleMember[]>()
  const judged = (rule: DeviceRule): readonly RuleMember[] => {
    const key = JSON.stringify([rule.kind, rule.test])
    const members = rules.get(key) ?? judgeRule(rule, ruled)
    rules.set(key, members)
    return members
  }
  return {
    ...facts,
    devices,
    roomOf: (deviceId, sees) => names.get(areaOf(deviceId, sees) ?? '') ?? null,
    bound,
    slice: (deviceId, cap) => {
      const device = devices.get(deviceId)
      if (device === undefined) return null
      return cap === 'battery' || isOnline(device) ? stateOf(deviceId, cap) : null
    },
    lastState: (deviceId, cap) => (devices.has(deviceId) ? stateOf(deviceId, cap) : null),
    membersOf: (rule, sees) =>
      membersSeenBy(rule, judged(rule), { sees, roomOf: (id) => areaOf(id, sees) }, parents),
  }
}
