/** The devices one question is about: named by a person, placed in rooms, read for their state. */
import {
  DeviceRole,
  DeviceType,
  type HomeDeviceRow,
  type HomeKind,
  isGroupingDeviceType,
  normalizeSearchText,
} from '@dominevo/types'
import { type NotRead, sentences } from './home-answer.js'
import { closestNames, findNamed, kindWordsOf, meansEverything, type Named } from './home-names.js'
import { kindOf, stateCapsOf, stateOf } from './home-state.js'
import { type DeviceRead, readStatuses } from './home-statuses.js'
import type { HomeArea, HomeDevice, HomeReads } from './ports.js'

/** A device with the name of its room, as a person would say it. */
export interface PlacedDevice extends HomeDevice {
  readonly room: string | null
  /**
   * Whether the hub knows what this device can do. Its capabilities are gone from the hub while the
   * node it runs on is away: then "it has none" is not known, and what it was declared as decides.
   */
  readonly capsKnown: boolean
}

/** A device with what a person would call it. */
export interface KnownDevice extends PlacedDevice {
  readonly kind: HomeKind
  /** A sensor of which nothing says what it senses now: it may be the contact of a window. */
  readonly mayBeOpening: boolean
}

export interface DeviceQuestion {
  readonly name?: string | undefined
  readonly room?: string | undefined
  readonly kind?: HomeKind | undefined
  /** Every one that all the words fit, and not only the ones that are called so. */
  readonly every?: boolean | undefined
}

/** How many known names a hint gives. */
const HINT_NAMES = 12
/** How many near names an unknown one is answered with. */
const CLOSEST_NAMES = 5

/** One of these is on every device the hub knows the capabilities of. */
const ANY_DEVICE_CAPS = ['device-status', 'feature-probe', 'snapshot']
/** `listDeviceIdsByCaps` takes so many at a time. */
const CAPS_PER_CALL = 16

/** The roles of a sensor that do not say what it senses. */
const VAGUE_ROLES: ReadonlySet<string> = new Set([
  DeviceRole.BinarySensor,
  DeviceRole.EnumSensor,
  DeviceRole.GenericSensor,
])

/**
 * What a home always has a state for: one of these whose capability is gone is not known, never
 * passed over. A feeder or a boiler may well have none.
 */
const ALWAYS_SAYS: ReadonlySet<HomeKind> = new Set(['lock', 'door_or_window', 'cover'])

type RoomRow = Pick<HomeDevice, 'id' | 'areaId' | 'location' | 'parentDeviceId'>

/** The room of a device. A child without one is where its parent is. */
export function roomsOf(
  devices: readonly RoomRow[],
  areas: readonly HomeArea[],
): (device: RoomRow) => string | null {
  const areaNames = new Map(areas.map((area) => [area.id, area.name]))
  const byId = new Map(devices.map((device) => [device.id, device]))
  const ownRoom = (device: RoomRow): string | null =>
    (device.areaId ? areaNames.get(device.areaId) : undefined) ?? (device.location || null)
  return (device) => {
    const parent = device.parentDeviceId === null ? undefined : byId.get(device.parentDeviceId)
    return ownRoom(device) ?? (parent ? ownRoom(parent) : null)
  }
}

/** Every device this person sees, the ones that are switched off as well. */
export async function everyPlacedDevice(reads: HomeReads): Promise<readonly PlacedDevice[]> {
  const [devices, areas, live] = await Promise.all([
    reads.devices(),
    reads.areas(),
    reads.devicesWith(ANY_DEVICE_CAPS),
  ])
  const known = new Set(live)
  const roomOf = roomsOf(devices, areas)
  return devices.map((device) => ({
    ...device,
    room: roomOf(device),
    capsKnown: device.hasFunctionCap !== undefined || known.has(device.id),
  }))
}

/** Every enabled device this person sees. */
export async function placedDevices(reads: HomeReads): Promise<readonly PlacedDevice[]> {
  return (await everyPlacedDevice(reads)).filter((device) => !device.disabled)
}

export async function knownDevices(reads: HomeReads): Promise<readonly KnownDevice[]> {
  const [devices, contacts] = await Promise.all([
    placedDevices(reads),
    reads.devicesWith(['contact']),
  ])
  const hasContact = new Set(contacts)
  return devices.map((device) => {
    const { type, role, capsKnown } = device
    return {
      ...device,
      kind: kindOf(type, hasContact.has(device.id) || role === DeviceRole.ContactSensor),
      mayBeOpening: !capsKnown && type === DeviceType.Sensor && (!role || VAGUE_ROLES.has(role)),
    }
  })
}

/** The devices that have one of these capabilities, and those that were declared as such a thing. */
export async function devicesHaving(
  reads: HomeReads,
  caps: readonly string[],
  declaredAs: readonly DeviceType[],
): Promise<readonly PlacedDevice[]> {
  const [devices, ids] = await Promise.all([placedDevices(reads), reads.devicesWith(caps)])
  const having = new Set(ids)
  return devices.filter((device) => having.has(device.id) || declaredAs.includes(device.type))
}

/** The devices with one of the capabilities a thing of their kind says its state with. */
async function devicesSaying(
  reads: HomeReads,
  devices: readonly KnownDevice[],
): Promise<ReadonlySet<number>> {
  const caps = [...new Set(devices.flatMap((device) => stateCapsOf(device.kind)))]
  const chunks = Array.from({ length: Math.ceil(caps.length / CAPS_PER_CALL) }, (_, at) =>
    caps.slice(at * CAPS_PER_CALL, (at + 1) * CAPS_PER_CALL),
  )
  return new Set((await Promise.all(chunks.map((some) => reads.devicesWith(some)))).flat())
}

export function namedOf(device: PlacedDevice & { readonly kind?: HomeKind }): Named {
  const { name, room, type, kind, role } = device
  return { name, room, kindWords: kindWordsOf(type, kind === 'door_or_window', role) }
}

export function knownNames(names: readonly (string | null)[]): string {
  const distinct = [...new Set(names.filter((name) => name !== null && name !== ''))]
  const left = distinct.length - HINT_NAMES
  return distinct.slice(0, HINT_NAMES).join(', ') + (left > 0 ? `, and ${left} more` : '')
}

/** A miss is told in the person's own words: what a model adds to it is a place or a kind nobody named. */
const TOLD_PLAINLY =
  'Say so in the words of the person and name what there is. Name no page, section or menu of the app, and no type or category of device.'

/** Nothing has that name, and what is closest to it. */
export function noSuch(what: string, things: readonly Named[], asked: string): string {
  const near = closestNames(things, asked, CLOSEST_NAMES)
  return near.length === 0
    ? `There is no ${what} to find. ${TOLD_PLAINLY}`
    : `No ${what} has that name. The closest are: ${near.join(', ')}. ${TOLD_PLAINLY}`
}

/** Whether the words mean all the cameras: they say no more than that, and no name or room has them. */
export function allCamerasMeant(cameras: readonly PlacedDevice[], asked: string): boolean {
  return meansEverything(asked) && findNamed(cameras, asked, namedOf).best.length === 0
}

/** No camera is called so. What is read from it is about the name: nothing was looked at. */
export function noSuchCamera(cameras: readonly PlacedDevice[], asked: string): string {
  const names = closestNames(cameras.map(namedOf), asked, cameras.length)
  return `No camera has that name or place. The cameras are: ${knownNames(names)}. Say so and name them. Never say that no camera is on or working: that was not looked at.`
}

export type Picked<T> =
  | { readonly ok: true; readonly devices: readonly T[]; readonly place: string | null }
  | { readonly ok: false; readonly hint: string }

/** No room is called so: the rooms there are, and what has that name without being one. */
function noSuchRoom<T extends PlacedDevice>(
  devices: readonly T[],
  rooms: readonly Named[],
  room: string,
): string {
  const near = closestNames(rooms, room, HINT_NAMES)
  const called = findNamed(devices, room, namedOf).best
  return [
    near.length === 0
      ? 'No device has a room.'
      : `No room has that name. The rooms are: ${near.join(', ')}.`,
    ...(called.length > 0
      ? [`What has that name: ${knownNames(called.map(({ name }) => name))}.`]
      : []),
    TOLD_PLAINLY,
  ].join(' ')
}

/** The devices in the room that was named. An unknown room is said with the nearest that exist. */
export function inRoom<T extends PlacedDevice>(
  devices: readonly T[],
  room: string | undefined,
): Picked<T> {
  if (room === undefined) return { ok: true, devices, place: null }
  const rooms = [...new Set(devices.map((device) => device.room))]
    .filter((known) => known !== null)
    .map((name): Named => ({ name, room: null, kindWords: [] }))
  const exact = rooms.filter(({ name }) => normalizeSearchText(name) === normalizeSearchText(room))
  const best = exact.length > 0 ? exact : findNamed(rooms, room, (one) => one).best
  const wanted = new Set(best.map(({ name }) => name))
  if (wanted.size === 0) return { ok: false, hint: noSuchRoom(devices, rooms, room) }
  const [only] = best
  return {
    ok: true,
    devices: devices.filter((device) => device.room !== null && wanted.has(device.room)),
    place: wanted.size === 1 ? (only?.name ?? null) : [...wanted].join(', '),
  }
}

export interface Asked {
  readonly devices: readonly KnownDevice[]
  readonly place: string | null
  /** Nothing has the name, or no room has it: nothing was looked at, so nothing was counted. */
  readonly missed: boolean
  /** What to say of the choice: a name nobody has, one found somewhere else. */
  readonly hint: string | null
}

/** None of what was asked is there: what is there instead, when a room was named. */
const noneOfKind = (there: readonly PlacedDevice[], place: string | null): string | null =>
  sentences(
    `There is none of those ${place === null ? 'in the home' : `in ${place}`}.`,
    place !== null &&
      there.length > 0 &&
      `What is there: ${knownNames(there.map(({ name }) => name))}.`,
    TOLD_PLAINLY,
  )

/** The devices a question means. Groups are not things to list. */
export function devicesFor(all: readonly KnownDevice[], question: DeviceQuestion): Asked {
  const { name, kind } = question
  const listed = all.filter((device) => !isGroupingDeviceType(device.type))
  const picked = inRoom(listed, question.room)
  if (!picked.ok) return { devices: [], place: null, missed: true, hint: picked.hint }
  const ofKind = (devices: readonly KnownDevice[]): readonly KnownDevice[] =>
    kind === undefined
      ? devices
      : devices.filter(
          (device) => device.kind === kind || (kind === 'door_or_window' && device.mayBeOpening),
        )
  const { place } = picked
  if (name === undefined) {
    const devices = ofKind(picked.devices)
    return {
      devices,
      place,
      missed: false,
      hint: devices.length === 0 ? noneOfKind(picked.devices, place) : null,
    }
  }
  const here = findNamed(picked.devices, name, namedOf)
  // The name decides: a room or a kind that was guessed wrong does not hide the thing.
  const elsewhere = here.best.length === 0 && question.room !== undefined
  const found = elsewhere ? findNamed(listed, name, namedOf) : here
  if (found.best.length === 0) {
    const hint = noSuch('device', listed.map(namedOf), name)
    return { devices: [], place, missed: true, hint }
  }
  const best = question.every ? [...found.best, ...found.others] : found.best
  const kept = ofKind(best)
  const others = question.every ? [] : found.others.map((device) => device.name)
  return {
    devices: kept.length > 0 ? kept : best,
    missed: false,
    place: elsewhere ? null : place,
    hint: sentences(
      elsewhere && `Not in ${place}: this is what has that name in the home.`,
      kept.length === 0 && 'It is not of the kind that was asked.',
      others.length > 0 && `These may be meant as well: ${knownNames(others)}.`,
    ),
  }
}

export interface ReadRow {
  readonly row: HomeDeviceRow
  /** Why its state is not known; `null` = it is. */
  readonly unread: NotRead | null
  /** It has nothing that says a state, so there is nothing to be on, open or unknown. */
  readonly stateless: boolean
}

function unreadState(read: DeviceRead, state: HomeDeviceRow['state']): NotRead | null {
  const { device, caps, statuses } = read
  if (state === 'offline') {
    return { name: device.name, reason: 'offline', sinceMs: device.lastSeenAt ?? null }
  }
  if (state !== 'unknown') return null
  // A lock whose contact answered has still not said whether it is locked.
  const said = caps.some((cap) => cap !== 'contact' && statuses[cap] !== undefined)
  return { name: device.name, reason: said ? 'not_reported' : 'no_answer', sinceMs: null }
}

/** The devices with their state, in the order given. */
export async function rowsOf(
  reads: HomeReads,
  devices: readonly KnownDevice[],
): Promise<readonly ReadRow[]> {
  const saying = await devicesSaying(reads, devices)
  const isStateless = (device: KnownDevice): boolean =>
    device.capsKnown &&
    device.kind !== 'camera' &&
    !ALWAYS_SAYS.has(device.kind) &&
    !saying.has(device.id)
  const read = await readStatuses(
    reads,
    devices.map((device) => ({
      device,
      caps: isStateless(device) ? [] : stateCapsOf(device.kind),
    })),
  )
  return devices.map((device, at) => {
    const one = read[at] ?? { device, caps: [], statuses: {} }
    const stateless = isStateless(device)
    const state = stateless && device.online ? { state: null, reading: null } : stateOf(one)
    return {
      row: {
        deviceId: device.id,
        name: device.name,
        room: device.room,
        kind: device.kind,
        ...state,
      },
      unread: unreadState(one, state.state),
      stateless,
    }
  })
}
