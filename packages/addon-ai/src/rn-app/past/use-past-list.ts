/** use-past-list — the list of the kept chats as it is now, and what a search finds in it. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createTextReader, findTitles, type FoundChat, searchTexts } from './chat-search.js'
import type { ChatList, ChatStore, ChatSummary } from './chat-store.js'

/** The texts are read once the typing pauses; the titles at each letter. */
const PAUSE_MS = 200
const NO_CHATS: readonly ChatSummary[] = []

export const useChatList = (store: ChatStore): ChatList =>
  useSyncExternalStore(store.subscribe, store.list, store.list)

export interface PastSearch {
  /** `null`: nothing is looked for. */
  readonly found: readonly FoundChat[] | null
  readonly busy: boolean
  /** The older texts were left out. */
  readonly bounded: boolean
}

interface InTexts {
  readonly of: readonly FoundChat[]
  readonly chats: readonly ChatSummary[]
  readonly words: string
  readonly done: boolean
  readonly whole: boolean
}

export function usePastSearch(store: ChatStore, list: ChatList, typed: string): PastSearch {
  const words = typed.trim()
  const chats = list.phase === 'ready' ? list.chats : NO_CHATS
  const reader = useMemo(() => createTextReader(store.read), [store])
  const titles = useMemo(() => findTitles(chats, words), [chats, words])
  const [texts, setTexts] = useState<InTexts | null>(null)
  useEffect(() => {
    if (words === '') return undefined
    let wanted = true
    const byTitle = new Set(titles.map(({ chat }) => chat.id))
    const start: InTexts = { of: [], chats, words, done: false, whole: true }
    const run = async (): Promise<void> => {
      setTexts(start)
      const whole = await searchTexts({
        chats: chats.filter(({ id }) => !byTitle.has(id)),
        words,
        reader,
        wanted: () => wanted,
        onFound: (one) =>
          setTexts((now) => ({ ...(now ?? start), of: [...(now ?? start).of, one] })),
      })
      if (wanted) setTexts((now) => ({ ...(now ?? start), done: true, whole }))
    }
    const timer = setTimeout(() => void run(), PAUSE_MS)
    return () => {
      wanted = false
      clearTimeout(timer)
    }
  }, [chats, words, titles, reader])
  if (words === '') return { found: null, busy: false, bounded: false }
  const current = texts?.words === words && texts.chats === chats ? texts : null
  return {
    found: [...titles, ...(current?.of ?? [])],
    busy: current?.done !== true,
    bounded: current?.done === true && !current.whole,
  }
}
