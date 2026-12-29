/**
 * use-past-chats — the chats of this person kept on this phone (planning#1665): the store of who is here now, and the
 * keeper that writes the chat on the screen into it.
 */
import { type KitFiles, logger } from '@dominevo/viewer-kit'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatSession } from './chat-session.js'
import { PAST } from './kit-parts.js'
import { type ChatKeeper, createChatKeeper, type KeptPhotos } from './past/chat-keeper.js'
import { type ChatStore, createChatStore } from './past/chat-store.js'

export type Past =
  /** This viewer keeps no chat. */
  | { readonly kind: 'none' }
  /** Nobody has said yet who is here. */
  | { readonly kind: 'soon' }
  | { readonly kind: 'kept'; readonly store: ChatStore; readonly keeper: ChatKeeper }

export interface PastChats {
  readonly past: Past
  /** The person is gone: the conversation is emptied, and nothing of it is written. */
  readonly forget: () => void
}

const NAMESPACE = 'chats'
const noFiles = (): null => null
const useKitFiles = PAST?.useKitFiles
/** Decided once, as every hook has to be. */
const useFiles: () => KitFiles | null =
  useKitFiles === undefined ? noFiles : () => useKitFiles(NAMESPACE)

/** Not a secret: it only has to differ from the others of this person. */
const newId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`

export function usePastChats(session: ChatSession, photos: () => KeptPhotos): PastChats {
  const files = useFiles()
  const store = useMemo(
    () =>
      files?.availability.available === true
        ? createChatStore({
            files,
            now: () => Date.now(),
            // The name of a file and a reason: never a word of a chat.
            trouble: (trouble) => logger.warn('chat', 'a kept chat', trouble),
          })
        : null,
    [files],
  )
  const now = useRef<ChatStore | null>(store)
  const [keeper] = useState(() =>
    PAST === null
      ? null
      : createChatKeeper({
          session,
          store: () => now.current,
          newId,
          photos,
          notKept: (count) => logger.warn('chat', 'photos of a chat were not kept', { count }),
        }),
  )
  const forget = useCallback(
    () => (keeper === null ? session.leave() : keeper.forget()),
    [keeper, session],
  )
  useLayoutEffect(() => {
    const before = now.current
    now.current = store
    if (before === null || before === store) return
    // The files are of somebody else now.
    before.close()
    forget()
  }, [store, forget])
  useEffect(() => {
    if (store === null) return
    void store.load()
    // What was asked before there was a store.
    keeper?.retry()
  }, [store, keeper])

  const availability = files?.availability
  const soon = availability?.available === false && availability.why === 'no-scope'
  const past = useMemo<Past>(() => {
    if (store !== null && keeper !== null) return { kind: 'kept', store, keeper }
    return { kind: soon ? 'soon' : 'none' }
  }, [store, keeper, soon])
  return { past, forget }
}
