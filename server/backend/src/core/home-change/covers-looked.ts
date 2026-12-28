/** Where the covers of a sentence are looked for: one search for each kind that it joins with an "and". */
import { DeviceType } from '@dominevo/types'
import { saysCoverKind } from '../home-read/cover-words.js'
import { coversSaid, isCalled } from '../home-read/covers-said.js'
import { devicesFor, type KnownDevice, knownNames } from '../home-read/home-devices.js'
import { findNamed, saysAll, tellingWords } from '../home-read/home-names.js'
import { isByHand } from './change-guards.js'
import type { ChangePorts } from './ports.js'
import { asksForWayIn } from './way-in.js'

type Devices = readonly KnownDevice[]

export interface Look {
  readonly ask: string
  readonly devices: Devices
}

export interface Looked {
  readonly looks: readonly Look[]
  /** What is in the room that was said, or in the home. */
  readonly there: Devices
  /** The room that was said. */
  readonly place: string | null
  readonly hint: string | null
  /** The covers there are, when two kinds stand together and nothing says which is meant. */
  readonly unclear: Devices | null
  /** Fits a word of each kind, and nothing says that it is the one. */
  readonly dropped: Devices
}

const isCover = ({ type }: KnownDevice): boolean => type === DeviceType.Cover

/** Of two kinds side by side the second has to be the name or the room: "the blind of the garage". */
function isExplained(device: KnownDevice, ask: string, others: readonly string[]): boolean {
  const fits = (words: readonly string[], name: string, room: string | null = null): boolean =>
    findNamed([device], words.join(' '), () => ({ name, room, kindWords: [] })).best.length > 0
  const called = tellingWords(device.name)
  const naming = others.filter((word) => coversSaid(word) === null)
  return (
    fits([ask], device.name) ||
    (device.room !== null && fits(others, device.room)) ||
    (fits(others, device.name, device.room) &&
      (called.every((word) => others.includes(word)) ||
        (naming.length > 0 && fits(naming, device.name))))
  )
}

/** A cover that is only moved by hand and that the words mean, also when this person is not told its role. */
export async function wayInMeant(ports: ChangePorts, all: Devices, name: string): Promise<Devices> {
  if (!asksForWayIn(name)) return []
  const covers = all.filter(isCover)
  const facts = await ports.facts(covers.map(({ id }) => id))
  const kinds = coversSaid(name)?.kinds
  return covers.filter(({ id }) => {
    const role = facts.get(id)?.role
    return (
      isByHand(facts.get(id)) && (kinds === undefined || !saysCoverKind(role) || kinds.has(role))
    )
  })
}

/** The covers are looked for in the room that was said, and nowhere else. */
export async function coversLooked(
  ports: ChangePorts,
  all: Devices,
  name: string,
  room: string | undefined,
): Promise<Looked> {
  const every = saysAll(name)
  const here = room === undefined ? null : devicesFor(all, { room })
  const nothing = { looks: [], place: here?.place ?? null, unclear: null, dropped: [] }
  if (here?.missed) return { ...nothing, there: [], hint: here.hint }
  const there = here?.devices ?? all
  const whole = devicesFor(there, { name, every })
  // Only one thing has that name in the whole home: the room was said wrong.
  const isCalledSo = (device: KnownDevice): boolean => isCalled(device.name, name)
  const exact = every || whole.devices.length > 0 ? [] : all.filter(isCover).filter(isCalledSo)
  if (here !== null && exact.length === 1) {
    const hint = `Not in ${here.place}: this is what has that name in the home.`
    return { ...nothing, there, looks: [{ ask: name, devices: exact }], hint }
  }
  const said = coversSaid(
    name,
    all.flatMap((device) => [device.name, device.room ?? '']),
  )
  const one = {
    ...nothing,
    there,
    looks: [{ ask: name, devices: whole.devices }],
    hint: whole.hint,
  }
  if (said === null || whole.devices.some(isCalledSo)) return one
  if (said.asks.length === 1) {
    const { apart } = said
    if (apart === null) return one
    const dropped = whole.devices.filter(
      (device) => isCover(device) && !isExplained(device, name, apart),
    )
    const devices = whole.devices.filter((device) => !dropped.includes(device))
    const unclear = devices.length === 0 ? there.filter(isCover) : null
    return { ...one, looks: [{ ask: name, devices }], unclear, dropped }
  }
  const looks = await Promise.all(
    said.asks.map(async (ask): Promise<Look> => {
      const found = devicesFor(there, { name: ask, every }).devices
      const wayIn = await wayInMeant(ports, there, ask)
      return { ask, devices: [...found, ...wayIn.filter((device) => !found.includes(device))] }
    }),
  )
  return { ...nothing, there, looks, hint: null }
}

/** Which of the kinds that were said is not there. */
export function notThere(asks: readonly string[], place: string | null): string | null {
  if (asks.length === 0) return null
  const which = asks.join(', ')
  return place === null
    ? `Nothing there fits: ${which}. Say so.`
    : `Not in ${place}: ${which}. Say so.`
}

/** The covers of the room, or of the home when it has none: for whoever has to say which is meant. */
export function coversThere(there: Devices, all: Devices): string {
  const covers = (there.some(isCover) ? there : all).filter(isCover)
  return covers.length === 0
    ? 'There is no cover.'
    : `The covers are: ${knownNames(covers.map(({ name }) => name))}.`
}
