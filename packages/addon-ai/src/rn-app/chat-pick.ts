/**
 * chat-pick — who a conversation was given (planning#1665), and the list to pick from. Pure.
 *
 * Automatic is a pick like the others, and the first. The ids are the kit's and the hub's own, handed back as they
 * came: none is made, read or shown here. A model that is gone stays the pick, and nobody takes its place.
 */
import type { AiAvailability, AiChatChoice, AiUnavailableReason } from '@dominevo/viewer-kit'
import type { OwnChoice } from './own/own-accounts.js'
import type { PhotoEye } from './photo-kit.js'

export interface ChatModel {
  readonly id: string
  /** Empty: the name was never heard. */
  readonly label: string
  /** The name of the person's own account it is from; absent = none of theirs. Kept, so a chat can say it is gone. */
  readonly own?: string
}
export type ChatPick = 'auto' | ChatModel

/** What the kit and the hub are told. */
export const pickId = (pick: ChatPick): string => (pick === 'auto' ? pick : pick.id)

/** The pick of an id, with its name when it is in the list. */
export function pickOf(
  id: string,
  choices: readonly AiChatChoice[],
  own: readonly OwnChoice[] = [],
): ChatPick {
  if (id === 'auto') return 'auto'
  const listed = choices.find((choice) => choice.id === id)
  if (listed !== undefined) return modelOf(listed)
  const mine = own.find((choice) => choice.id === id)
  return mine === undefined ? { id, label: '' } : { id, label: mine.label, own: mine.own }
}

function modelOf({ id, label, owner, provider }: AiChatChoice): ChatModel {
  return { id, label, ...(owner === 'mine' && provider !== null ? { own: provider } : {}) }
}

/** Why an entry cannot be picked: a reason of the kit, or its hub answered and does not offer it any more. */
export type WhyNot = AiUnavailableReason | 'gone' | NonNullable<OwnChoice['why']>

/** There are photos in the chat: who looks at them for a model that cannot, or `null` when nobody does. */
export interface Looking {
  readonly eye: PhotoEye | null
}

export interface PickOption {
  readonly pick: ChatPick
  readonly picked: boolean
  readonly why: WhyNot | null
  /** `null`: Automatic, or a model that is not in the list. */
  readonly choice: AiChatChoice | null
  /** Of an account of the person. */
  readonly mine: boolean
  /** Another model that looks at the photos of the chat for this one; `null`: none has to, or there are none. */
  readonly eye: PhotoEye | null
}

export interface PickList {
  readonly choices: readonly AiChatChoice[]
  readonly picked: ChatPick
  /** What the kit says of `picked`: it may be missing from the list because its hub is not reached. */
  readonly now: AiAvailability
  /** Models of the person's own accounts come before those of the house. */
  readonly ownFirst: boolean
  /** The models of their own accounts, also those that cannot answer now and that the hub may leave out. */
  readonly own?: readonly OwnChoice[]
  /** Absent: no photo is in question. */
  readonly looking?: Looking | null
}

/** Of one missing from the list: only a hub that answered can say that it is gone. */
function whyMissing(now: AiAvailability): WhyNot | null {
  if (now.state !== 'unavailable') return null
  return now.reason === 'model-not-available' ? 'gone' : now.reason
}

/** A model of the hub that sees no photo. This device's own is the kit's to judge: it sends nothing to another one. */
const isBlind = ({ reach, images }: AiChatChoice): boolean => reach !== 'device' && images === null

export function pickOptions(list: PickList): readonly PickOption[] {
  const { choices, picked, now, ownFirst, own = [], looking = null } = list
  const pickedId = pickId(picked)
  const optionOf = (choice: AiChatChoice): PickOption => {
    const { id, owner, availability } = choice
    const stuck = own.find((mine) => mine.id === id)?.why ?? null
    const why = stuck ?? (availability.state === 'unavailable' ? availability.reason : null)
    const helped = why === null && looking !== null && isBlind(choice)
    return {
      pick: modelOf(choice),
      picked: id === pickedId,
      why: helped && looking.eye === null ? 'images-not-supported' : why,
      choice,
      mine: owner === 'mine',
      eye: helped ? looking.eye : null,
    }
  }
  const of = (owner: AiChatChoice['owner']): readonly PickOption[] =>
    choices.filter((choice) => choice.owner === owner).map(optionOf)
  // The hub may leave out what cannot answer: it keeps its place, with the reason.
  const leftOut = own.flatMap(({ id, label, own: name, why }): readonly PickOption[] =>
    why === null || choices.some((choice) => choice.id === id)
      ? []
      : [
          {
            pick: { id, label, own: name },
            picked: id === pickedId,
            why,
            choice: null,
            mine: true,
            eye: null,
          },
        ],
  )
  const mine = [...of('mine'), ...leftOut]
  // This device, then the hub's in its order, one side before the other.
  const listed = [...of(null), ...(ownFirst ? [mine, of('house')] : [of('house'), mine]).flat()]
  const isMissing = picked !== 'auto' && !listed.some((option) => option.picked)
  const none = { choice: null, eye: null }
  return [
    { pick: 'auto', picked: picked === 'auto', why: null, mine: false, ...none },
    ...listed,
    ...(isMissing
      ? [
          {
            pick: picked,
            picked: true,
            why: whyMissing(now),
            mine: picked.own !== undefined,
            ...none,
          },
        ]
      : []),
  ]
}
