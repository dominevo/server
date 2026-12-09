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

/**
 * Closes an editor by going back over the entry that opened it. A second call
 * before the first `popstate` is ignored (Esc and the X in one tick), so two
 * closes never walk off the page.
 */
function goBackOverFormEntry(): void {
  if (backInFlight) return
  backInFlight = true
  const release = (): void => {
    backInFlight = false
    window.removeEventListener('popstate', release)
  }
  window.addEventListener('popstate', release)
  // A back that never lands (no previous entry) must not wedge later closes.
  window.setTimeout(release, 1000)
  window.history.back()
}

function hasAnyParam(keys: readonly string[]): boolean {
  const params = new URLSearchParams(window.location.search)
  return keys.some((key) => params.has(key))
}

export interface UseModalUrlFlagResult {
  readonly open: boolean
  /** The param's value while open (`1` for a plain flag, a subject id otherwise); null when shut. */
  readonly value: string | null
  /** Pushes one history entry carrying `?<key>=<value>` (default `1`); Back closes the modal. */
  readonly openModal: (value?: string) => void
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
  const [param, setParam] = useUrlQueryParam(key)
  const openModal = useCallback(
    (value: string = '1'): void => {
      if (new URLSearchParams(window.location.search).get(key) === value) return
      writeUrlParams({ [key]: value }, 'push')
    },
    [key],
  )
  const close = useCallback((): void => {
    if (!hasAnyParam([key])) return
    if (isFormOpenEntry()) {
      goBackOverFormEntry()
      return
    }
    setParam(null)
  }, [key, setParam])
  const swapTo = useCallback(
    (otherKey: string): void => {
      writeUrlParams({ [key]: null, [otherKey]: '1' }, isFormOpenEntry() ? 'replace-open' : 'push')
    },
    [key],
  )
  const value = param !== null && param !== '' ? param : null
  return { open: value !== null, value, openModal, close, swapTo }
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
    if (push) writeUrlParams({ [editKey]: null, [newKey]: '1' }, 'push')
    else {
      setEditParam(null)
      setNewParam('1')
    }
  }, [push, editKey, newKey, setEditParam, setNewParam])

  const openEdit = useCallback(
    (id: string): void => {
      if (push) writeUrlParams({ [newKey]: null, [editKey]: id }, 'push')
      else {
        setNewParam(null)
        setEditParam(id)
      }
    },
    [push, editKey, newKey, setEditParam, setNewParam],
  )

  const close = useCallback((): void => {
    if (push && isFormOpenEntry() && hasAnyParam([newKey, editKey])) {
      goBackOverFormEntry()
      return
    }
    setNewParam(null)
    setEditParam(null)
  }, [push, newKey, editKey, setEditParam, setNewParam])

  return { state, openNew, openEdit, close }
}
