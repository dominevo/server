/**
 * The Devices page layout (`list` | `integration`), remembered per browser: guarded
 * `localStorage`, default `list`. A blocked store keeps the choice for this page only.
 */
import { useCallback, useState } from 'react'

export const DEVICES_VIEW_STORAGE_KEY = 'dominevo.admin.devices.view'

export type DevicesView = 'list' | 'integration'

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function readDevicesView(storage: Storage | null = browserStorage()): DevicesView {
  if (storage === null) return 'list'
  try {
    return storage.getItem(DEVICES_VIEW_STORAGE_KEY) === 'integration' ? 'integration' : 'list'
  } catch {
    return 'list'
  }
}

export function writeDevicesView(
  view: DevicesView,
  storage: Storage | null = browserStorage(),
): void {
  if (storage === null) return
  try {
    storage.setItem(DEVICES_VIEW_STORAGE_KEY, view)
  } catch {
    /* storage blocked or full — the choice lasts for this page only */
  }
}

/** `?view=` wins over the remembered choice, so a link opens the view it names. */
function viewFromUrl(): DevicesView | null {
  try {
    const raw = new URLSearchParams(window.location.search).get('view')
    return raw === 'integration' || raw === 'list' ? raw : null
  } catch {
    return null
  }
}

export function useDevicesView(): readonly [DevicesView, (next: DevicesView) => void] {
  const [view, setView] = useState<DevicesView>(() => viewFromUrl() ?? readDevicesView())
  const update = useCallback((next: DevicesView): void => {
    setView(next)
    writeDevicesView(next)
  }, [])
  return [view, update] as const
}
