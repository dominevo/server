/**
 * inbox-api — the History tab's reads and writes against `notificationOwnHistory` (planning#1426). One hook
 * keeps the list (cursor paging, hub-side filters), one the unread counts, one the writes: marking and deleting
 * are optimistic and roll back with a message when the hub refuses. A watch / push-extension credential is
 * view-only on this cap, so a write here is the phone session's.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCapClient, useNotice, type KitCapClient } from '@dominevo/viewer-kit'
import {
  INITIAL_PAGING,
  buildInboxQuery,
  inboxQueryKey,
  flippedBy,
  inboxView,
  mustKeepLoading,
  pagingFailed,
  pagingLoaded,
  removeEntries,
  restoreIfCurrent,
  setRead,
  unreadAfter,
  type EntryLookup,
  type InboxFilters,
  type InboxPaging,
  type InboxUnread,
  type InboxView,
} from './inbox-model.js'
import {
  InboxDeleteResultSchema,
  InboxEntryAnswerSchema,
  InboxMarkResultSchema,
  InboxPageSchema,
  InboxUnreadSchema,
  type InboxEntry,
} from './inbox-schemas.js'
import { createInboxMarks, type InboxMarks } from './inbox-marks.js'
import { errorText } from './nc-model.js'
import { useNcT } from './use-nc-t.js'

const CAP = 'notificationOwnHistory'

export interface InboxList {
  readonly paging: InboxPaging
  readonly setPaging: (next: (prev: InboxPaging) => InboxPaging) => void
  readonly view: InboxView
  readonly loadMore: () => void
  readonly reload: () => void
  /** Identifies the list on screen: another question, or the same one asked again, is another list. */
  readonly listKey: string
}

/** The marks under way, shared by the reads and the writes of one History screen. */
export function useInboxMarks(): InboxMarks {
  const [marks] = useState(createInboxMarks)
  return marks
}

/** The person's inbox for these filters; a filter change starts a new list (a cursor never crosses filters). */
export function useInboxList(filters: InboxFilters, marks: InboxMarks): InboxList {
  const client = useCapClient()
  const [paging, setPaging] = useState<InboxPaging>(INITIAL_PAGING)
  const key = inboxQueryKey(filters)
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const ticket = useRef(0)
  /** The clock the cursor was issued under: later pages reuse it so a "today" bound does not drift. */
  const issuedAt = useRef(Date.now())
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    const mine = ++ticket.current
    issuedAt.current = Date.now()
    setPaging(() => INITIAL_PAGING)
    readPage(client, marks, buildInboxQuery(filtersRef.current, null, issuedAt.current)).then(
      (page) => {
        if (ticket.current === mine) setPaging((prev) => pagingLoaded(prev, page, 'replace'))
      },
      () => {
        if (ticket.current === mine) setPaging((prev) => pagingFailed(prev, 'first'))
      },
    )
    return () => {
      ticket.current++
    }
  }, [client, marks, key, nonce, setPaging])

  const cursor = paging.nextCursor
  const moreState = paging.more
  const loadMore = useCallback((): void => {
    if (cursor === null || moreState === 'loading') return
    const mine = ticket.current
    setPaging((prev) => ({ ...prev, more: 'loading' }))
    readPage(client, marks, buildInboxQuery(filtersRef.current, cursor, issuedAt.current)).then(
      (page) => {
        if (ticket.current === mine) setPaging((prev) => pagingLoaded(prev, page, 'append'))
      },
      () => {
        if (ticket.current === mine) setPaging((prev) => pagingFailed(prev, 'more'))
      },
    )
  }, [client, marks, cursor, moreState, setPaging])

  // An empty page that still has a cursor is not "no results": keep asking until it answers something or runs out.
  useEffect(() => {
    if (mustKeepLoading(paging)) loadMore()
  }, [paging, loadMore])

  const reload = useCallback((): void => setNonce((n) => n + 1), [])
  return {
    paging,
    setPaging,
    view: inboxView(paging),
    loadMore,
    reload,
    listKey: `${key}#${nonce}`,
  }
}

async function readPage(
  client: KitCapClient,
  marks: InboxMarks,
  input: object,
): Promise<{
  readonly entries: readonly InboxEntry[]
  readonly nextCursor?: string
}> {
  const read = marks.reading()
  const { raw, correct } = await client.query(CAP, 'getOwnHistory', input).then(
    (answer) => ({ raw: answer, ...read.answered() }),
    (err: unknown) => {
      read.answered()
      throw err
    },
  )
  const page = InboxPageSchema.parse(raw)
  // No `ifChangedSince` is ever sent, so the hub cannot answer `unchanged`; if it does, that is an error, not an empty list.
  if (page.unchanged) throw new Error('unexpected unchanged answer')
  return { ...page, entries: correct(page.entries) }
}

export interface InboxUnreadRead {
  readonly unread: InboxUnread
  readonly set: (next: (prev: InboxUnread) => InboxUnread) => void
  readonly reload: () => void
}

export function useInboxUnread(marks: InboxMarks): InboxUnreadRead {
  const client = useCapClient()
  const [unread, set] = useState<InboxUnread>({ kind: 'loading' })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let live = true
    const read = marks.reading()
    client.query(CAP, 'getOwnUnread', {}).then(
      (raw) => {
        const { crossed } = read.answered()
        if (!live) return
        if (crossed) {
          marks.whenIdle(() => {
            if (live) setNonce((n) => n + 1)
          })
          return
        }
        const parsed = InboxUnreadSchema.parse(raw)
        set({ kind: 'ready', total: parsed.total, groups: parsed.groups })
      },
      () => {
        read.answered()
        if (live) set({ kind: 'failed' })
      },
    )
    return () => {
      live = false
    }
  }, [client, marks, nonce])
  const reload = useCallback((): void => setNonce((n) => n + 1), [])
  return { unread, set, reload }
}

export interface InboxWrites {
  /** Mark these entries read / unread now; rolls back, with a message, when the hub says no. */
  readonly mark: (entries: readonly InboxEntry[], read: boolean) => Promise<boolean>
  /** Mark what was shown on screen: the same write and the same rollback, without a message (nobody asked for it). */
  readonly markSeen: (entries: readonly InboxEntry[]) => Promise<boolean>
  /** Remove these entries now; they come back, with a message, when the hub says no. */
  readonly remove: (entries: readonly InboxEntry[]) => Promise<boolean>
}

export function useInboxWrites(
  paging: InboxPaging,
  setPaging: (next: (prev: InboxPaging) => InboxPaging) => void,
  setUnread: (next: (prev: InboxUnread) => InboxUnread) => void,
  order: InboxFilters['order'],
  queryKey: string,
  marks: InboxMarks,
  reload: () => void,
): InboxWrites {
  const client = useCapClient()
  const notice = useNotice()
  const t = useNcT()
  const entriesRef = useRef(paging.entries)
  entriesRef.current = paging.entries
  /** The loaded copy when there is one (it carries optimistic flips a caller's older object does not). */
  const latest = useCallback(
    (entry: InboxEntry): InboxEntry => entriesRef.current.find((e) => e.id === entry.id) ?? entry,
    [],
  )
  const keyRef = useRef(queryKey)
  keyRef.current = queryKey

  const write = useCallback(
    async (entries: readonly InboxEntry[], read: boolean, quiet: boolean): Promise<boolean> => {
      // Judged on the entries handed in: one opened by a delivery link is not in the loaded page, and still
      // has to reach the hub and move the counters.
      const changed = flippedBy(entries.map(latest), read)
      if (changed.length === 0) return true
      const ids = changed.map((e) => e.id)
      setPaging((prev) => ({ ...prev, entries: setRead(prev.entries, ids, read).entries }))
      setUnread((prev) => unreadAfter(prev, changed, read ? -1 : 1))
      const answered = marks.begin({ kind: 'mark', ids, read })
      try {
        InboxMarkResultSchema.parse(await client.mutate(CAP, 'markOwnRead', { ids, read }))
        answered(true)
        return true
      } catch (err) {
        answered(false)
        setPaging((prev) => ({ ...prev, entries: setRead(prev.entries, ids, !read).entries }))
        setUnread((prev) => unreadAfter(prev, changed, read ? 1 : -1))
        if (!quiet) notice({ title: t('app.inbox.markFailed'), message: errorText(err) })
        return false
      }
    },
    [client, latest, marks, notice, setPaging, setUnread, t],
  )

  const mark = useCallback(
    (entries: readonly InboxEntry[], read: boolean) => write(entries, read, false),
    [write],
  )
  const markSeen = useCallback(
    (entries: readonly InboxEntry[]) => write(entries, true, true),
    [write],
  )

  const remove = useCallback(
    async (entries: readonly InboxEntry[]): Promise<boolean> => {
      const ids = entries.map((e) => e.id)
      const issuedKey = keyRef.current
      const { removed } = removeEntries(entriesRef.current, ids)
      setPaging((prev) => ({ ...prev, entries: removeEntries(prev.entries, ids).entries }))
      const wasUnread = entries.map(latest).filter((e) => e.read !== true)
      setUnread((prev) => unreadAfter(prev, wasUnread, -1))
      const answered = marks.begin({ kind: 'delete', ids })
      try {
        InboxDeleteResultSchema.parse(await client.mutate(CAP, 'deleteOwn', { ids }))
        answered(true)
        return true
      } catch (err) {
        const { short } = answered(false)
        setPaging((prev) => ({
          ...prev,
          entries: restoreIfCurrent(prev.entries, removed, order, issuedKey, keyRef.current),
        }))
        setUnread((prev) => unreadAfter(prev, wasUnread, 1))
        if (short) reload()
        notice({ title: t('app.inbox.deleteFailed'), message: errorText(err) })
        return false
      }
    },
    [client, latest, marks, notice, order, reload, setPaging, setUnread, t],
  )

  return useMemo(() => ({ mark, markSeen, remove }), [mark, markSeen, remove])
}

/** One entry by its `dlv_` reference (a push or an open target): absent, deleted and not theirs all read `missing`. */
export function useInboxEntryByRef(ref: string | null): {
  readonly lookup: EntryLookup
  readonly retry: () => void
} {
  const client = useCapClient()
  const [lookup, setLookup] = useState<EntryLookup>({ kind: 'loading' })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    if (ref === null) return
    let live = true
    setLookup({ kind: 'loading' })
    client.query(CAP, 'getOwnEntry', { ref }).then(
      (raw) => {
        if (!live) return
        const { entry } = InboxEntryAnswerSchema.parse(raw)
        setLookup(entry === null ? { kind: 'missing' } : { kind: 'found', entry })
      },
      (err: unknown) => {
        if (live) setLookup({ kind: 'failed', message: errorText(err) })
      },
    )
    return () => {
      live = false
    }
  }, [client, ref, nonce])
  const retry = useCallback((): void => setNonce((n) => n + 1), [])
  return { lookup, retry }
}
