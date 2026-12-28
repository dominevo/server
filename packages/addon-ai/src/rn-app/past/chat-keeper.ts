/**
 * chat-keeper — writes down the conversation on the screen (planning#1665). It listens to the session and saves after
 * each ended answer, after what is known of it changes, and when a chat is left with an answer half written.
 *
 * What it holds belongs to one chat. `forget` is for the conversation of a person who is gone: it is emptied and nothing
 * of it is written, whoever the store belongs to by now.
 */
import { type ChatState, type Exchange, reduceChat } from '../chat-model.js'
import type { ChatSession } from '../chat-session.js'
import { type PastChat, pastExchange } from './chat-format.js'
import type { ChatStore, SaveProblem } from './chat-store.js'

export interface ChatKeeper {
  /** Why the chat on the screen is not saved as it is; `null` = it is, or there is nothing to save. */
  readonly problem: () => SaveProblem | null
  readonly subscribe: (listener: () => void) => () => void
  /** The id of the chat on the screen; `null` = it was never saved. */
  readonly current: () => string | null
  readonly open: (id: string, chat: PastChat) => void
  /** Saves what is not saved yet: a store is there now, or has room again. */
  readonly retry: () => void
  /** Every save asked for so far has ended. */
  readonly settled: () => Promise<void>
  /** The chat on the screen was deleted: it is emptied, and not written again. */
  readonly drop: () => void
  readonly forget: () => void
}

export interface ChatKeeperDeps {
  readonly session: ChatSession
  /** `null`: nothing is kept here. */
  readonly store: () => ChatStore | null
  readonly newId: () => string
}

const same = (a: readonly Exchange[], b: readonly Exchange[]): boolean =>
  a.length === b.length && a.every((exchange, index) => exchange === b[index])

export function createChatKeeper({ session, store, newId }: ChatKeeperDeps): ChatKeeper {
  let last = session.state()
  let id: string | null = null
  /** As they were given to the store, or came from it. */
  let given: readonly Exchange[] = last.exchanges
  let problem: SaveProblem | null = null
  let muted = false
  let used: ChatStore | null = null
  let pending: Promise<unknown> = Promise.resolve()
  const listeners = new Set<() => void>()

  const setProblem = (next: SaveProblem | null): void => {
    if (problem === next) return
    problem = next
    for (const listener of [...listeners]) listener()
  }

  const put = ({ chatId, exchanges }: ChatState): void => {
    const to = store()
    if (to === null || exchanges.length === 0) return
    used = to
    const chat = id ?? newId()
    id = chat
    given = exchanges
    const saving = to.save(chat, { exchanges: exchanges.map(pastExchange) }).then((result) => {
      // Of a chat left meanwhile there is nothing to say here.
      if (session.state().chatId !== chatId) return
      if (result === 'closed') {
        // Barred by a deletion: if that fails, the next `retry` has it written.
        if (given === exchanges) given = []
        return
      }
      setProblem(result === 'saved' ? null : result)
    })
    pending = Promise.allSettled([pending, saving])
  }

  const check = (force: boolean): void => {
    if (last.run !== null || (!force && same(last.exchanges, given))) return
    put(last)
  }

  session.subscribe(() => {
    const before = last
    last = session.state()
    if (before.chatId === last.chatId) {
      check(false)
      return
    }
    if (before.run !== null && !muted) put(reduceChat(before, { type: 'stopped' }))
    id = null
    given = last.exchanges
    setProblem(null)
  })

  /** The chat is emptied and nothing of it is written. */
  const empty = (how: () => void): void => {
    muted = true
    how()
    muted = false
  }

  return {
    problem: () => problem,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    current: () => id,
    open: (chat, { exchanges }) => {
      session.open(exchanges)
      used = store()
      id = chat
    },
    retry: () => check(problem !== null),
    settled: async () => void (await pending),
    drop: () => empty(session.renew),
    forget: () => {
      used?.close()
      empty(session.leave)
    },
  }
}
