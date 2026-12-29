/** use-kept-chats — the chats of this person on this device, to count them; `null` = they are not kept, or not all read. */
import { useSyncExternalStore } from 'react'
import type { ChatSummary } from './past/chat-store.js'
import type { Past } from './use-past-chats.js'

const never = (): (() => void) => () => undefined

export function useKeptChats(past: Past): readonly ChatSummary[] | null {
  const store = past.kind === 'kept' ? past.store : null
  const list = useSyncExternalStore(
    store?.subscribe ?? never,
    () => store?.list() ?? null,
    () => null,
  )
  return list?.phase === 'ready' && list.unread === 0 ? list.chats : null
}
