/**
 * use-activity-prefs — what the Activity section remembers on THIS device: Timeline or List, and whether the
 * list shows previews. A view preference, not a setting of the hub, so it is written as it changes (through
 * the kit's per-device `useKitStorage`, keyed by hub and person). A host older than host API 9 has none: the
 * choices then last until the section closes.
 */
import { useCallback, useEffect, useState } from 'react'
import { useKitStorage, type KitStorage } from '@dominevo/viewer-kit'
import { parseFlag, parseViewMode, type ActivityViewMode } from './activity-detail-model.js'

const NAMESPACE = 'nc-activity'
const KEY_VIEW = 'view'
const KEY_PREVIEWS = 'previews'

/** The kit's storage when the host offers it (host API 9), else undefined. */
export function resolveStorage(kitStorage: ((namespace: string) => KitStorage) | undefined): KitStorage | undefined {
  return typeof kitStorage === 'function' ? kitStorage(NAMESPACE) : undefined
}

export interface ActivityPrefs {
  readonly mode: ActivityViewMode
  readonly previews: boolean
  readonly setMode: (next: ActivityViewMode) => void
  readonly setPreviews: (next: boolean) => void
}

export function useActivityPrefs(): ActivityPrefs {
  const storage = resolveStorage(useKitStorage)
  const ready = storage?.ready === true
  const [mode, setModeState] = useState<ActivityViewMode>('timeline')
  const [previews, setPreviewsState] = useState(true)

  useEffect(() => {
    if (storage === undefined || !ready) return
    let live = true
    void Promise.all([storage.getItem(KEY_VIEW), storage.getItem(KEY_PREVIEWS)]).then(
      ([view, flag]) => {
        if (!live) return
        setModeState(parseViewMode(view))
        setPreviewsState(parseFlag(flag, true))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `storage` is a new object per render; `ready` is what changes
  }, [ready])

  const setMode = useCallback(
    (next: ActivityViewMode): void => {
      setModeState(next)
      // save-discard: a device-local view preference, not a setting of the hub
      if (storage !== undefined && ready) void storage.setItem(KEY_VIEW, next).catch(() => undefined)
    },
    [storage, ready],
  )
  const setPreviews = useCallback(
    (next: boolean): void => {
      setPreviewsState(next)
      // save-discard: a device-local view preference, not a setting of the hub
      if (storage !== undefined && ready) void storage.setItem(KEY_PREVIEWS, next ? '1' : '0').catch(() => undefined)
    },
    [storage, ready],
  )
  return { mode, previews, setMode, setPreviews }
}
