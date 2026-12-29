/** photo-eye — who looks at the photos of a chat when it is not the one who answers (planning#1665). Pure. */
import type { AiChatChoice, KitTextVars } from '@dominevo/viewer-kit'
import { type ChatPick, pickId } from './chat-pick.js'
import type { PhotoEye } from './photo-kit.js'
import type { ChatText } from './use-chat-text.js'

/** `null`: the one who answers sees them, no photo leaves this device, or nobody can look at one. */
export function photoEyeOf(
  pick: ChatPick,
  choices: readonly AiChatChoice[],
  seeing: PhotoEye | null,
): PhotoEye | null {
  if (pick === 'auto') return seeing
  const choice = choices.find(({ id }) => id === pickId(pick))
  if (choice === undefined || choice.reach === 'device' || choice.images !== null) return null
  return seeing
}

export function photoEyeWords(text: ChatText, { label, reach, provider }: PhotoEye): string {
  if (reach === 'hub-local')
    return label === null
      ? text('chat.photo.eye.hub')
      : text('chat.photo.eye.model', { model: label })
  const key = label === null ? 'chat.photo.eye.service' : 'chat.photo.eye.online'
  const model: KitTextVars = label === null ? {} : { model: label }
  return provider === null ? text(key, model) : text(`${key}.by`, { ...model, service: provider })
}
