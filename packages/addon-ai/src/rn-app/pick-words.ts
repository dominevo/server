/** pick-words — the name and the line under it of each entry of "who answers" (planning#1665). Pure. */
import type { ChatPick, PickOption } from './chat-pick.js'
import type { OwnAccounts } from './own/own-accounts.js'
import type { PhotoEye } from './photo-kit.js'
import type { ChatText } from './use-chat-text.js'

/** What a pick is called where it stands alone: on the line above the chat, and in the settings. */
export function pickName(text: ChatText, pick: ChatPick): string {
  if (pick === 'auto') return text('chat.pick.auto')
  return pick.label === '' ? text('chat.pick.unnamed') : pick.label
}

/** Whom Automatic asks: not said to a person with no account of their own. */
export type AutomaticOrder = 'itself' | 'own-first' | 'house-only'

export function automaticOrder(own: OwnAccounts | null, ownFirst: boolean): AutomaticOrder {
  if (own === null || !own.allowed || own.accounts.length === 0) return 'itself'
  return ownFirst ? 'own-first' : 'house-only'
}

const AUTOMATIC: Readonly<Record<AutomaticOrder, string>> = {
  itself: 'chat.pick.auto.note',
  'own-first': 'chat.pick.auto.ownFirst',
  'house-only': 'chat.pick.auto.houseOnly',
}

/** `isPhone`: this device is one. */
export function pickDetail(
  text: ChatText,
  option: PickOption,
  isPhone: boolean,
  automatic: AutomaticOrder,
): string {
  if (option.pick === 'auto') return text(AUTOMATIC[automatic])
  const place = pickPlace(text, option, isPhone)
  const photos = photoWords(text, option)
  return [place, photos].filter((words) => words !== '').join(' · ')
}

function photoWords(text: ChatText, { why, choice, eye }: PickOption): string {
  if (why !== null) return ''
  if (eye !== null) return helperWords(text, eye)
  return (choice?.images ?? null) === null ? '' : text('chat.pick.sees')
}

/** Who looks at the photos for it. */
function helperWords(text: ChatText, { label, reach }: PhotoEye): string {
  const where = reach === 'hub-cloud' ? '.online' : ''
  return label === null
    ? text(`chat.pick.eye.other${where}`)
    : text(`chat.pick.eye${where}`, { model: label })
}

function pickPlace(text: ChatText, option: PickOption, isPhone: boolean): string {
  const { why, choice } = option
  if (why !== null) return text(`chat.pick.why.${why}`)
  if (choice === null) return ''
  if (choice.availability.state === 'preparing') return text('chat.pick.preparing')
  switch (choice.reach) {
    case 'device':
      return text(isPhone ? 'chat.pick.stays.phone' : 'chat.pick.stays.other')
    case 'hub-local':
      return text('chat.past.who.hub')
    case 'hub-cloud':
      return choice.provider === null
        ? text('chat.pick.online')
        : text('chat.pick.online.by', { service: choice.provider })
    case null:
      return ''
  }
}
