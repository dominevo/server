/**
 * The Devices page layout (`list` | `integration`), remembered per browser: guarded
 * `localStorage`, default `list`. A blocked store keeps the choice for this page only.
 */
import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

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

function parseView(raw: string | null): DevicesView | null {
  return raw === 'integration' || raw === 'list' ? raw : null
}

/**
 * `?view=` wins over the remembered choice, so a link opens the view it names. Choosing a view
 * writes it to the URL (replaced, through the router) as well as to storage, so a reload or a
 * shared link keeps it.
 */
export function useDevicesView(): readonly [DevicesView, (next: DevicesView) => void] {
  const [params, setParams] = useSearchParams()
  const [remembered, setRemembered] = useState<DevicesView>(() => readDevicesView())
  const view = parseView(params.get('view')) ?? remembered
  const update = useCallback(
    (next: DevicesView): void => {
      setRemembered(next)
      writeDevicesView(next)
      setParams(
        (current) => {
          const merged = new URLSearchParams(current)
          merged.set('view', next)
          return merged
        },
        { replace: true },
      )
    },
    [setParams],
  )
  return [view, update] as const
}
