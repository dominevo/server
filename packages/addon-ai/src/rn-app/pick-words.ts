/** pick-words — the name and the line under it of each entry of "who answers" (planning#1665). Pure. */
import type { ChatPick, PickOption } from './chat-pick.js'
import type { ChatText } from './use-chat-text.js'

/** What a pick is called where it stands alone: on the line above the chat, and in the settings. */
export function pickName(text: ChatText, pick: ChatPick): string {
  if (pick === 'auto') return text('chat.pick.auto')
  return pick.label === '' ? text('chat.pick.unnamed') : pick.label
}

/** `isPhone`: this device is one. */
export function pickDetail(text: ChatText, option: PickOption, isPhone: boolean): string {
  const place = pickPlace(text, option, isPhone)
  const sees = option.why === null && (option.choice?.images ?? null) !== null
  if (!sees) return place
  return place === '' ? text('chat.pick.sees') : `${place} · ${text('chat.pick.sees')}`
}

function pickPlace(text: ChatText, option: PickOption, isPhone: boolean): string {
  const { pick, why, choice } = option
  if (why !== null) return text(`chat.pick.why.${why}`)
  if (pick === 'auto') return text('chat.pick.auto.note')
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
