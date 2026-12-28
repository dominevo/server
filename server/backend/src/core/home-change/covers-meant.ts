/**
 * Which covers a name means (planning#1694). The kind is the one a device was declared with: "all the
 * curtains" moves no shutter, whatever it is called. A cover of which nobody said the kind is meant
 * only when its own name says it; else it is left out and said so, never guessed. Pure.
 */
import { saysCoverKind } from '../home-read/cover-words.js'
import type { KnownDevice } from '../home-read/home-devices.js'
import { coverKindsSaid } from '../home-read/home-names.js'
import type { FactsOf } from './ports.js'

export interface CoversMeant {
  readonly meant: readonly KnownDevice[]
  /** Nobody said what kind of cover it is. */
  readonly unsure: readonly KnownDevice[]
  /** Called so, and declared as another kind. */
  readonly otherKind: readonly KnownDevice[]
  /** Of the kind that was said, while another one has the name. */
  readonly more: readonly KnownDevice[]
}

export function coversMeant(
  asked: readonly KnownDevice[],
  own: readonly KnownDevice[],
  facts: FactsOf,
  name: string,
  /** "All the blinds": every one of the kind, whatever its name. */
  every: boolean,
): CoversMeant {
  const nothing = { unsure: [], otherKind: [], more: [] }
  const kinds = coverKindsSaid(name)
  const covers = asked.filter(({ id }) => facts.get(id)?.type === 'cover')
  if (kinds === null || covers.length === 0) {
    return { ...nothing, meant: own.length > 0 ? own : asked }
  }
  const roleOf = ({ id }: KnownDevice): string | null => facts.get(id)?.role ?? null
  /** Its name says the kind, in any language: "Tapparella" is a blind. */
  const saysKind = ({ name: called }: KnownDevice): boolean =>
    [...(coverKindsSaid(called) ?? [])].some((kind) => kinds.has(kind))
  const isOwn = (device: KnownDevice): boolean => own.includes(device)
  const ofKind = covers.filter((device) => kinds.has(roleOf(device) ?? ''))
  const untold = covers.filter((device) => !saysCoverKind(roleOf(device)))
  const told = untold.filter((device) => isOwn(device) || saysKind(device))
  const named = [...ofKind, ...untold].filter(isOwn)
  const unsure = untold.filter((device) => !told.includes(device))
  const otherKind = covers.filter(
    (device) => isOwn(device) && !ofKind.includes(device) && !untold.includes(device),
  )
  const all = covers.filter((device) => ofKind.includes(device) || told.includes(device))
  if (every) return { meant: all, unsure, otherKind, more: [] }
  if (named.length > 0) {
    return { ...nothing, meant: named, more: all.filter((device) => !isOwn(device)) }
  }
  if (all.length > 0) return { meant: all, unsure, otherKind, more: [] }
  // Nothing is of that kind: the one that is called so is what the person means.
  return { ...nothing, meant: otherKind, unsure }
}
