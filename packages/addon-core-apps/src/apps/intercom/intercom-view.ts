/**
 * intercom-view — what the Intercom page shows for the walkie's state, as pure rules (planning#1305, planning#1475).
 *
 * The host owns the engine and answers with a state; the page only chooses what to draw. An answer that did not
 * ARRIVE is its own state, never an empty list: "nobody to call" is claimed only from a list that came back empty,
 * and "not set up" only from an answer of no registration.
 */
import type { KitWalkie, KitWalkieTarget } from '@dominevo/viewer-kit'

export type IntercomBodyView = 'not-set-up' | 'checking' | 'unsupported' | 'unanswered' | 'list'

/** Which body the page draws, in the order the viewer's own screen decided it. */
export function bodyOf(
  walkie: Pick<KitWalkie, 'support' | 'registration' | 'targets'>,
): IntercomBodyView {
  const supported = walkie.support.status === 'supported'
  if (supported && walkie.registration === 'missing') return 'not-set-up'
  const reading =
    supported && (walkie.registration === 'pending' || walkie.targets.status === 'pending')
  if (walkie.support.status === 'checking' || reading) return 'checking'
  if (walkie.support.status === 'unsupported') return 'unsupported'
  if (walkie.targets.status !== 'answered') return 'unanswered'
  return 'list'
}

/** The catalogue key of the line under a row's name, or `null` for a device with no owner to name. */
export function rowDescriptionKey(target: KitWalkieTarget): string | null {
  if (target.state === 'dnd') return 'v2.intercom.dnd'
  if (target.state === 'unreachable') return 'v2.intercom.unreachable'
  return target.kind === 'group' ? 'v2.intercom.members' : null
}

/** A catalog icon name per row: a household call, a device that cannot be called, a device. */
export function rowIconOf(target: KitWalkieTarget): string {
  if (target.kind === 'group') return 'users'
  return target.state === 'dnd' ? 'bell-off' : 'radio'
}

/** The floor is being asked for or held. */
export function holdsFloor(talk: KitWalkie['talk']): boolean {
  return talk.phase === 'starting' || talk.phase === 'talking'
}

/** The button of `target` is the one holding the floor. */
export function isActive(talk: KitWalkie['talk'], target: KitWalkieTarget): boolean {
  return holdsFloor(talk) && talk.phase !== 'idle' && talk.target.key === target.key
}

export function hasRows(targets: KitWalkie['targets']): boolean {
  return targets.status === 'answered' && (targets.groups.length > 0 || targets.devices.length > 0)
}
