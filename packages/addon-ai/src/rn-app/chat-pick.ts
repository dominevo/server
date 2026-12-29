/**
 * chat-pick — who a conversation was given (planning#1665), and the list to pick from. Pure.
 *
 * Automatic is a pick like the others, and the first. The ids are the kit's and the hub's own, handed back as they
 * came: none is made, read or shown here. A model that is gone stays the pick, and nobody takes its place.
 */
import type { AiAvailability, AiChatChoice, AiUnavailableReason } from '@dominevo/viewer-kit'

export interface ChatModel {
  readonly id: string
  /** Empty: the name was never heard. */
  readonly label: string
}
export type ChatPick = 'auto' | ChatModel

/** What the kit and the hub are told. */
export const pickId = (pick: ChatPick): string => (pick === 'auto' ? pick : pick.id)

/** The pick of an id, with its name when it is in the list. */
export function pickOf(id: string, choices: readonly AiChatChoice[]): ChatPick {
  if (id === 'auto') return 'auto'
  return { id, label: choices.find((choice) => choice.id === id)?.label ?? '' }
}

/** Why an entry cannot be picked: a reason of the kit, or its hub answered and does not offer it any more. */
export type WhyNot = AiUnavailableReason | 'gone'

export interface PickOption {
  readonly pick: ChatPick
  readonly picked: boolean
  readonly why: WhyNot | null
  /** `null`: Automatic, or a model that is not in the list. */
  readonly choice: AiChatChoice | null
}

export interface PickList {
  readonly choices: readonly AiChatChoice[]
  readonly picked: ChatPick
  /** What the kit says of `picked`: it may be missing from the list because its hub is not reached. */
  readonly now: AiAvailability
  /** Models of the person's own accounts come before those of the house. */
  readonly ownFirst: boolean
}

/** This device, then the hub's in its order, one side before the other. */
function inOrder(choices: readonly AiChatChoice[], ownFirst: boolean): readonly AiChatChoice[] {
  const of = (owner: AiChatChoice['owner']): readonly AiChatChoice[] =>
    choices.filter((choice) => choice.owner === owner)
  const sides = ownFirst ? [of('mine'), of('house')] : [of('house'), of('mine')]
  return [...of(null), ...sides.flat()]
}

/** Of one missing from the list: only a hub that answered can say that it is gone. */
function whyMissing(now: AiAvailability): WhyNot | null {
  if (now.state !== 'unavailable') return null
  return now.reason === 'model-not-available' ? 'gone' : now.reason
}

export function pickOptions({ choices, picked, now, ownFirst }: PickList): readonly PickOption[] {
  const pickedId = pickId(picked)
  const listed = inOrder(choices, ownFirst).map((choice): PickOption => {
    const { id, label, availability } = choice
    return {
      pick: { id, label },
      picked: id === pickedId,
      why: availability.state === 'unavailable' ? availability.reason : null,
      choice,
    }
  })
  const isMissing = picked !== 'auto' && !choices.some(({ id }) => id === pickedId)
  return [
    { pick: 'auto', picked: picked === 'auto', why: null, choice: null },
    ...listed,
    ...(isMissing ? [{ pick: picked, picked: true, why: whyMissing(now), choice: null }] : []),
  ]
}
