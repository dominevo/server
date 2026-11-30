/**
 * The Addons page layout (grid | table) and whether multi-addon packages are
 * grouped into one bundle card, remembered per browser. Every read and write of
 * `localStorage` is guarded: a blocked store keeps the choice for this page only.
 */
import { useCallback, useState } from 'react'

export const ADDONS_VIEW_STORAGE_KEY = 'dominevo.admin.addons.view'
/** Same key the page used for its grouped / flat toggle before the redesign. */
export const ADDONS_GROUPING_STORAGE_KEY = 'dominevo.addons.viewMode'

export type AddonsView = 'grid' | 'table'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    storage()?.setItem(key, value)
  } catch {
    // The choice then lasts for this visit only.
  }
}

export interface AddonsViewPreference {
  readonly view: AddonsView
  readonly setView: (next: AddonsView) => void
  /** True when packages that ship several addons show as one bundle card. */
  readonly grouped: boolean
  readonly setGrouped: (next: boolean) => void
}

export function useAddonsViewPreference(): AddonsViewPreference {
  const [view, setViewState] = useState<AddonsView>(() =>
    read(ADDONS_VIEW_STORAGE_KEY) === 'table' ? 'table' : 'grid',
  )
  const [grouped, setGroupedState] = useState<boolean>(
    () => read(ADDONS_GROUPING_STORAGE_KEY) !== 'flat',
  )
  const setView = useCallback((next: AddonsView): void => {
    setViewState(next)
    write(ADDONS_VIEW_STORAGE_KEY, next)
  }, [])
  const setGrouped = useCallback((next: boolean): void => {
    setGroupedState(next)
    write(ADDONS_GROUPING_STORAGE_KEY, next ? 'grouped' : 'flat')
  }, [])
  return { view, setView, grouped, setGrouped }
}
