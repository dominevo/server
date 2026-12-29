/**
 * chat-keeper — writes down the conversation on the screen (planning#1665). It listens to the session and saves when a
 * question is sent, when its answer ends, and after what is known of an ended one changes. A question is written with
 * its answer as a stopped one: the app may be closed before it ends, and then that is what it is.
 *
 * What it holds belongs to one chat. `forget` is for the conversation of a person who is gone: it is emptied and nothing
 * of it is written, whoever the store belongs to by now.
 */
import { type ChatState, type Exchange, photoIdsOf, reduceChat } from '../chat-model.js'
import type { ChatSession } from '../chat-session.js'
import { type PastChat, pastExchange } from './chat-format.js'
import type { ChatStore, Removal, SaveProblem } from './chat-store.js'

export interface ChatKeeper {
  /** Why the chat on the screen is not saved as it is; `null` = it is, or there is nothing to save. */
  readonly problem: () => SaveProblem | null
  /** The photos of the chat on the screen that this phone did not keep when it was last saved. */
  readonly unkept: () => readonly string[]
  readonly subscribe: (listener: () => void) => () => void
  /** What the chat on the screen is called in the store, also while no save of it went well; `null` = no save was asked, or it is empty. */
  readonly current: () => string | null
  /** The chat on the screen was deleted while its answer was being written: nothing of it is kept until it goes on. */
  readonly deleted: () => boolean
  readonly open: (id: string, chat: PastChat) => void
  /** Saves what is not saved yet: a store is there now, or has room again. */
  readonly retry: () => void
  /** Reads the list again, if it could not all be read, and saves what waited for it. */
  readonly reload: () => Promise<void>
  /** Every save asked for so far has ended. */
  readonly settled: () => Promise<void>
  /**
   * Runs a deletion. The chat on the screen goes with its file, unless its answer is being written: that one stays, and
   * is written again, as a new chat, only when the person goes on with it. One that had no file is saved, if it can be.
   */
  readonly deleting: (removing: () => Promise<Removal>) => Promise<Removal>
  readonly forget: () => void
}

export interface ChatKeeperDeps {
  readonly session: ChatSession
  /** `null`: nothing is kept here. */
  readonly store: () => ChatStore | null
  readonly newId: () => string
  readonly photos: () => KeptPhotos
  /** How many photos of a chat that was saved were not kept: for the log. */
  readonly notKept: (count: number) => void
}

/** The photos of the person on this phone. One that is not kept is deleted when the app starts again. */
export interface KeptPhotos {
  /** `false`: not all of them are kept. */
  readonly keep: (ids: readonly string[]) => Promise<boolean>
  readonly discard: (ids: readonly string[]) => void
}

const same = (a: readonly Exchange[], b: readonly Exchange[]): boolean =>
  a.length === b.length && a.every((exchange, index) => exchange === b[index])

const NO_PHOTOS: readonly string[] = []

export function createChatKeeper(deps: ChatKeeperDeps): ChatKeeper {
  const { session, store, newId, photos, notKept } = deps
  let last = session.state()
  let id: string | null = null
  /** As they were given to the store, or came from it. */
  let given: readonly Exchange[] = last.exchanges
  /** Who answered it then. */
  let givenTo = last.pick
  /** The run whose question was given to it. */
  let begun: number | null = null
  let problem: SaveProblem | null = null
  let unkept = NO_PHOTOS
  let deleted = false
  let muted = false
  let used: ChatStore | null = null
  let pending: Promise<unknown> = Promise.resolve()
  const listeners = new Set<() => void>()

  const tell = (): void => {
    for (const listener of [...listeners]) listener()
  }
  const setProblem = (next: SaveProblem | null): void => {
    if (problem === next) return
    problem = next
    tell()
  }
  const setUnkept = (next: readonly string[]): void => {
    if (unkept.join('\n') === next.join('\n')) return
    unkept = next
    tell()
  }
  const wait = (task: Promise<unknown>): void => {
    pending = Promise.allSettled([pending, task])
  }

  /** Deletes those that nothing on the screen needs: a message handed back still has its own. */
  const dropPhotos = (ids: readonly string[]): void => {
    const needed = new Set(photoIdsOf(session.state()))
    const free = ids.filter((photo) => !needed.has(photo))
    if (free.length > 0) photos().discard(free)
  }

  /** Each alone, so one that cannot be kept is known by its id. */
  const keepPhotos = async (ids: readonly string[]): Promise<readonly string[]> => {
    const kept = await Promise.all(
      ids.map((photo) =>
        photos()
          .keep([photo])
          .catch(() => false),
      ),
    )
    const lost = ids.filter((_photo, index) => kept[index] !== true)
    if (lost.length > 0) notKept(lost.length)
    return lost
  }

  const put = (to: ChatStore, { exchanges, pick, conversation }: ChatState): void => {
    used = to
    const chat = id ?? newId()
    id = chat
    wait(
      to
        .save(chat, {
          exchanges: exchanges.map(pastExchange),
          model: pick === 'auto' ? null : pick,
          conversation,
        })
        .then(async (result) => {
          const ids = exchanges.flatMap((exchange) => exchange.photos.map((photo) => photo.id))
          // Only what a file names is kept, so none stays that no chat could delete.
          const lost = result === 'saved' ? await keepPhotos(ids) : null
          // Of a chat left or deleted meanwhile there is nothing to say here.
          if (id !== chat || result === 'closed') return
          if (lost !== null) setUnkept(lost)
          setProblem(result === 'saved' ? null : result)
        }),
    )
  }
  /** Its only question is back in the field: there is no chat any more. */
  const discard = (to: ChatStore): void => {
    setProblem(null)
    const chat = id
    if (chat === null) return
    wait(
      to.remove([chat]).then(({ gone, photos: named }) => {
        dropPhotos(named)
        // Still there, it is the file of the next question; gone, one sent meanwhile needs another.
        if (id !== chat || !gone.includes(chat)) return
        id = null
        // What its save said may have come after it was handed back.
        setProblem(null)
        if (last.exchanges.length > 0) keep(last, true)
      }),
    )
  }

  const keep = (state: ChatState, force: boolean): void => {
    const to = store()
    if (to === null || deleted) return
    const { run } = state
    if (run !== null && run.id === begun && !force) return
    begun = run?.id ?? null
    // As it is if the app is closed now: an answer asked again has not lost the one before.
    const now = reduceChat(state, { type: 'stopped' })
    const { exchanges, pick } = now
    if (!force && same(exchanges, given) && pick === givenTo) return
    given = exchanges
    givenTo = pick
    if (exchanges.length === 0) discard(to)
    else put(to, now)
  }
  /** Every run has a higher id than those before it. */
  const lastAsked = (): number => last.exchanges.at(-1)?.runId ?? 0
  const retry = (): void => keep(last, problem !== null)

  session.subscribe(() => {
    const before = last
    last = session.state()
    if (before.chatId === last.chatId) {
      // The person goes on with it.
      if (last.run !== null && last.run.id !== before.run?.id) deleted = false
      keep(last, false)
      return
    }
    // Its file is gone already, and it was not gone on with.
    if (deleted) dropPhotos(photoIdsOf(before))
    if (before.run !== null && !muted) keep(reduceChat(before, { type: 'stopped' }), false)
    id = null
    given = last.exchanges
    givenTo = last.pick
    begun = null
    deleted = false
    setUnkept(NO_PHOTOS)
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
    unkept: () => unkept,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    current: () => (last.exchanges.length === 0 ? null : id),
    deleted: () => deleted,
    open: (chat, { exchanges, model, conversation }) => {
      // One kept before conversations had a name is known by its file from now on.
      session.open({ exchanges, pick: model ?? 'auto', conversation: conversation ?? chat })
      used = store()
      id = chat
    },
    retry,
    reload: async () => {
      await store()?.load()
      retry()
    },
    settled: async () => void (await pending),
    deleting: async (removing) => {
      // An answer that ends meanwhile was not seen yet either.
      const writing = last.run !== null
      const asked = lastAsked()
      const removal = await removing()
      if (id === null || !removal.gone.includes(id)) {
        dropPhotos(removal.photos)
        retry()
        return removal
      }
      // Lower: the last question was handed back, or the answer it was to replace is.
      const goneOn = lastAsked() > asked
      if (!writing && !goneOn) {
        empty(session.renew)
        dropPhotos(removal.photos)
        return removal
      }
      id = null
      setProblem(null)
      // Those of the chat on the screen stay with it.
      dropPhotos(removal.photos)
      if (goneOn) keep(last, true)
      else deleted = true
      return removal
    },
    forget: () => {
      used?.close()
      empty(session.leave)
    },
  }
}
