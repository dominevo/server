/**
 * URL ownership for create/edit modals: `?new=1` or `?edit=<id>` (replace, or push with `push`).
 * Mutually exclusive — opening one clears the other.
 */
import { useCallback, useMemo } from 'react'
import { isFormOpenEntry, useUrlQueryParam, writeUrlParams } from '../hooks/use-url-query'

export type ItemFormUrlState =
  | { readonly mode: 'closed' }
  | { readonly mode: 'new' }
  | { readonly mode: 'edit'; readonly id: string }

export interface UseItemFormUrlOptions {
  /** Query key for create (default `new`). Value is the literal `1` when open. */
  readonly newKey?: string
  /** Query key for edit id (default `edit`). */
  readonly editKey?: string
  /**
   * Opening adds a history entry, so Back returns to the previous view (the
   * list) instead of skipping past it; closing from that entry goes back.
   * Default false: the URL is replaced.
   */
  readonly push?: boolean
}

export interface UseItemFormUrlResult {
  readonly state: ItemFormUrlState
  readonly openNew: () => void
  readonly openEdit: (id: string) => void
  readonly close: () => void
}

let backInFlight = false
/** Which modal key the back in flight is closing; a second close of the SAME key is a double click. */
let backInFlightKey: string | null = null
/**
 * The one open a caller asked for while a back was still landing; it runs once the back has.
 * One slot only: the last request wins, which is what a human sees (two opens in one tick are
 * one intent, and a close after an open cancels it).
 */
let queuedAfterBack: (() => void) | null = null

/** Nested dialog keys, shallowest first: a modal owns every deeper key open above it. */
const NESTED_KEYS: readonly string[] = ['sub', 'sub2']

/** The nested keys sitting above `key` (a parent close removes them too). */
function nestedAbove(key: string): readonly string[] {
  const at = NESTED_KEYS.indexOf(key)
  return at === -1 ? NESTED_KEYS : NESTED_KEYS.slice(at + 1)
}

/**
 * Runs `fn` now, or, when a `history.back()` is still landing, right after it: a push made in
 * that window would be swallowed by the back that follows it.
 */
function runAfterPendingBack(fn: () => void): void {
  if (backInFlight) {
    queuedAfterBack = fn
    return
  }
  fn()
}

/**
 * Closes a modal by going back over the entry that opened it, and over every nested modal's
 * entry open above it (a parent close removes its children too). A second call for the SAME
 * key before the first `popstate` is ignored (Esc and the X in one tick), so two closes never
 * walk off the page; a close of ANOTHER key (a child saved, then its parent closed in the
 * same tick) runs once the first back has landed.
 */
function goBackOverFormEntry(key: string): void {
  if (backInFlight) {
    if (key === backInFlightKey) {
      // A close after a queued open cancels it: the last word wins.
      queuedAfterBack = null
      return
    }
    queuedAfterBack = () => goBackOverFormEntry(key)
    return
  }
  const params = new URLSearchParams(window.location.search)
  const steps = 1 + nestedAbove(key).filter((nested) => params.has(nested)).length
  backInFlight = true
  backInFlightKey = key
  const release = (): void => {
    if (!backInFlight) return
    backInFlight = false
    backInFlightKey = null
    window.removeEventListener('popstate', release)
    const queued = queuedAfterBack
    queuedAfterBack = null
    queued?.()
  }
  window.addEventListener('popstate', release)
  // A back that never lands (no previous entry) must not wedge later closes.
  window.setTimeout(release, 1000)
  window.history.go(-steps)
}

function hasAnyParam(keys: readonly string[]): boolean {
  const params = new URLSearchParams(window.location.search)
  return keys.some((key) => params.has(key))
}

export interface OpenModalOptions {
  /** Params this open consumes (a one-shot landing param): replaced away on the current entry first. */
  readonly consume?: readonly string[]
}

export interface UseModalUrlFlagResult {
  readonly open: boolean
  /** The param's value while open (`1` for a plain flag, a subject id otherwise); null when shut. */
  readonly value: string | null
  /** Pushes one history entry carrying `?<key>=<value>` (default `1`); Back closes the modal. */
  readonly openModal: (value?: string, options?: OpenModalOptions) => void
  /** Goes back over the entry `openModal` pushed; replaces the param on a deep link. */
  readonly close: () => void
  /** Hands over to another modal (`?<otherKey>=1`) on the SAME history entry: no push, no stale entry. */
  readonly swapTo: (otherKey: string) => void
}

/**
 * A modal owned by `?<key>=1` (a wizard, a scan, a log viewer) or by `?<key>=<id>` when the
 * modal has a subject (the device quick-detail). Same
 * mechanism as `useItemFormUrl({ push: true })`: opening pushes an entry,
 * Back closes, closing goes back over it, a reload or deep link opens it.
 */
export function useModalUrlFlag(key: string): UseModalUrlFlagResult {
  const [param] = useUrlQueryParam(key)
  const openModal = useCallback(
    (value: string = '1', options: OpenModalOptions = {}): void => {
      runAfterPendingBack(() => {
        const consume = options.consume ?? []
        if (consume.length > 0 && hasAnyParam(consume)) {
          writeUrlParams(Object.fromEntries(consume.map((name) => [name, null])), 'replace')
        }
        if (new URLSearchParams(window.location.search).get(key) === value) return
        writeUrlParams({ [key]: value }, 'push')
      })
    },
    [key],
  )
  const close = useCallback((): void => {
    if (!hasAnyParam([key])) return
    if (isFormOpenEntry()) {
      goBackOverFormEntry(key)
      return
    }
    // A deep link has no entry of its own to go back over: drop the param and its children.
    writeUrlParams(
      Object.fromEntries([key, ...nestedAbove(key)].map((name) => [name, null])),
      'replace',
    )
  }, [key])
  const swapTo = useCallback(
    (otherKey: string): void => {
      writeUrlParams(
        { [key]: null, [otherKey]: '1' },
        isFormOpenEntry() ? 'replace-open' : 'replace',
      )
    },
    [key],
  )
  const value = param !== null && param !== '' ? param : null
  return { open: value !== null, value, openModal, close, swapTo }
}

export interface UseModalUrlSlotResult {
  readonly open: boolean
  readonly openModal: () => void
  readonly close: () => void
}

/**
 * One of many same-looking modals (a row's dialog, one per field) sharing ONE query key: the
 * param's value names which instance is open (`?dlg=<id>`), so only that one renders open.
 * Same history behaviour as `useModalUrlFlag`; `close` of an instance that is not the open one
 * does nothing.
 */
export function useModalUrlSlot(key: string, id: string): UseModalUrlSlotResult {
  const flag = useModalUrlFlag(key)
  const { value, openModal: openValue, close: closeFlag } = flag
  const open = value === id
  const openModal = useCallback((): void => openValue(id), [openValue, id])
  const close = useCallback((): void => {
    if (value === id) closeFlag()
  }, [value, id, closeFlag])
  return { open, openModal, close }
}

/**
 * `useModalUrlSlot` shaped like `useState<boolean>`: `[open, setOpen]`, so a row's
 * `const [open, setOpen] = useState(false)` converts in one line.
 */
export function useModalUrlOpenState(
  key: string,
  id: string,
): readonly [boolean, (next: boolean) => void] {
  const { open, openModal, close } = useModalUrlSlot(key, id)
  const setOpen = useCallback(
    (next: boolean): void => {
      if (next) openModal()
      else close()
    },
    [openModal, close],
  )
  return [open, setOpen] as const
}

export function useItemFormUrl(options: UseItemFormUrlOptions = {}): UseItemFormUrlResult {
  const newKey = options.newKey ?? 'new'
  const editKey = options.editKey ?? 'edit'
  const push = options.push === true
  const [newParam, setNewParam] = useUrlQueryParam(newKey)
  const [editParam, setEditParam] = useUrlQueryParam(editKey)

  const state = useMemo((): ItemFormUrlState => {
    if (editParam !== null && editParam !== '') {
      return { mode: 'edit', id: editParam }
    }
    if (newParam === '1') return { mode: 'new' }
    return { mode: 'closed' }
  }, [editParam, newParam])

  const openNew = useCallback((): void => {
    if (push) runAfterPendingBack(() => writeUrlParams({ [editKey]: null, [newKey]: '1' }, 'push'))
    else {
      setEditParam(null)
      setNewParam('1')
    }
  }, [push, editKey, newKey, setEditParam, setNewParam])

  const openEdit = useCallback(
    (id: string): void => {
      if (push) runAfterPendingBack(() => writeUrlParams({ [newKey]: null, [editKey]: id }, 'push'))
      else {
        setNewParam(null)
        setEditParam(id)
      }
    },
    [push, editKey, newKey, setEditParam, setNewParam],
  )

  const close = useCallback((): void => {
    if (push && isFormOpenEntry() && hasAnyParam([newKey, editKey])) {
      goBackOverFormEntry(newKey)
      return
    }
    setNewParam(null)
    setEditParam(null)
  }, [push, newKey, editKey, setEditParam, setNewParam])

  return { state, openNew, openEdit, close }
}
