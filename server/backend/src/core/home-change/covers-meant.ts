/**
 * Which covers a name means (planning#1694). Without a word for all, the one that is called exactly so
 * goes first. Then the kind decides, and it is the one a device was declared with: "all the curtains"
 * moves no shutter, whatever it is called. A cover of which nobody said the kind is meant only when its
 * own name says it, or is said beside the kind; else it is left out and named, never guessed. What may
 * be moved at all is judged after this, for each one. Pure.
 */
import { coverKindName, saysCoverKind } from '../home-read/cover-words.js'
import { coversSaid, isCalled } from '../home-read/covers-said.js'
import type { KnownDevice } from '../home-read/home-devices.js'
import { findNamed } from '../home-read/home-names.js'
import type { FactsOf } from './ports.js'

type Devices = readonly KnownDevice[]

export interface CoversMeant {
  readonly meant: Devices
  /** Nobody said what kind of cover it is. */
  readonly unsure: Devices
  /** Called so, and declared as another kind. */
  readonly otherKind: Devices
  /** Of the kind that was said, while another one has the name. */
  readonly more: Devices
}

export const NONE_BESIDE = { unsure: [], otherKind: [], more: [] } as const

/** The ones that carry the words in their own name: not in their kind nor in their room. */
export const byOwnName = (devices: Devices, name: string): Devices =>
  findNamed(devices, name, (device) => ({ name: device.name, room: null, kindWords: [] })).best

export function coversMeant(
  asked: Devices,
  own: Devices,
  facts: FactsOf,
  name: string,
  /** "All the blinds": every one of the kind, whatever its name. */
  every: boolean,
): CoversMeant {
  const covers = asked.filter(({ id }) => facts.get(id)?.type === 'cover')
  const exact = every ? [] : covers.filter((device) => isCalled(device.name, name))
  const said = coversSaid(name)
  if (said === null || covers.length === 0) {
    const [first, more] = exact.length > 0 ? [exact, without(own, exact)] : [own, []]
    return { ...NONE_BESIDE, meant: first.length > 0 ? first : asked, more }
  }
  const { kinds, rest } = said
  const roleOf = ({ id }: KnownDevice): string | null => facts.get(id)?.role ?? null
  /** The kind its own name says, in any language: "Tapparella" is a blind. */
  const kindsInName = (device: KnownDevice): readonly string[] => [
    ...(coversSaid(device.name)?.kinds ?? []),
  ]
  const untold = covers.filter((device) => !saysCoverKind(roleOf(device)))
  const told = untold.filter(
    (device) => own.includes(device) || kindsInName(device).some((kind) => kinds.has(kind)),
  )
  const ofKind = covers.filter((device) => kinds.has(roleOf(device) ?? '') || told.includes(device))
  const unsure = without(untold, told)
  const otherKind = without(
    covers.filter((device) => own.includes(device)),
    ofKind,
  )
  if (every) return { meant: ofKind, unsure, otherKind, more: [] }
  if (exact.length > 0) return { ...NONE_BESIDE, meant: exact, more: without(ofKind, exact) }
  const named = ofKind.filter((device) => own.includes(device))
  if (named.length > 0) return { ...NONE_BESIDE, meant: named, more: without(ofKind, named) }
  if (ofKind.length > 0) return { meant: ofKind, unsure, otherKind, more: [] }
  // Nothing is of that kind: the one that is called so is what the person means.
  if (otherKind.length > 0) return { ...NONE_BESIDE, meant: otherKind, unsure }
  // "Tapparella est": the one cover called "Est", when its name says no other kind.
  const called = rest.length > 0 ? byOwnName(unsure, rest.join(' ')) : []
  const [only] = called
  return only !== undefined && called.length === 1 && kindsInName(only).length === 0
    ? { ...NONE_BESIDE, meant: [only], unsure: without(unsure, [only]) }
    : { ...NONE_BESIDE, meant: [], unsure }
}

const without = (devices: Devices, left: Devices): Devices =>
  devices.filter((device) => !left.includes(device))

/** What is moved by its name and was declared as another kind than the one that was said. */
export function declaredOtherwise(
  devices: Devices,
  facts: FactsOf,
  name: string,
): readonly string[] {
  const kinds = coversSaid(name)?.kinds
  if (kinds === undefined) return []
  return devices.flatMap((device) => {
    const role = facts.get(device.id)?.role
    return saysCoverKind(role) && !kinds.has(role)
      ? [`Declared as ${coverKindName(role)}: ${device.name}.`]
      : []
  })
}
