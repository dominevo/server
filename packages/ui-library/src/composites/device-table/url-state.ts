/**
 * useDeviceFilterUrlState — the device list's filter as URL state, in the shape
 * `useDataTableFilter` takes (`DataTableFilterControl`).
 *
 *   - Source of truth: the URL query string. Read on mount and on `popstate`
 *     (back/forward, and the Integrations page's `setExpand`); written with
 *     `history.replaceState` on every change.
 *   - Fallback: `localStorage[dominevo:<lsKey>:lastFilters]` — `{addon, type,
 *     role, q}` (never a page, never a view). Rehydrates a list whose URL has
 *     no filter of its own.
 *   - A default is stripped from the URL, so the URL stays canonical.
 *
 * Two scopes:
 *   - 'root'   — `addon`, `type`, `role`, `q`
 *   - 'nested' — `deviceAddon`, `deviceType`, `deviceRole`, `deviceQ` (a list
 *     inside the Integrations page's expanded row; the outer `?expand=` owns
 *     the integration, so `deviceAddon` is unused in practice)
 *
 * The page is NOT URL state any more: the table owns it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DataTableFilterState } from '../data-table-filter'
import type { DataTableFilterControl } from '../use-data-table-filter'
import {
  DEVICE_TABLE_INTEGRATION_GROUP,
  DEVICE_TABLE_ROLE_GROUP,
  DEVICE_TABLE_TYPE_GROUP,
} from './device-table'

export type DeviceFilterUrlScope = 'root' | 'nested'

export interface UseDeviceFilterUrlStateOptions {
  readonly scope: DeviceFilterUrlScope
  /** LocalStorage key prefix, e.g. `'devices'` -> `dominevo:devices:lastFilters`. */
  readonly lsKey: string
}

interface PersistedFilters {
  /** Legacy: written by the version that had a cards view. Read tolerantly, never applied. */
  readonly view?: string
  /** Comma-joined integration ids (or one id, for legacy entries). */
  readonly addon?: string | null
  readonly type?: string | null
  readonly role?: string | null
  readonly q?: string
}

type UrlParam = 'addon' | 'type' | 'role' | 'q'

const NESTED_PARAM: Readonly<Record<UrlParam, string>> = {
  addon: 'deviceAddon',
  type: 'deviceType',
  role: 'deviceRole',
  q: 'deviceQ',
}

function paramName(scope: DeviceFilterUrlScope, key: UrlParam): string {
  return scope === 'root' ? key : NESTED_PARAM[key]
}

function parseCsv(raw: string | null | undefined): readonly string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

function readPersisted(lsKey: string): PersistedFilters {
  try {
    const raw = localStorage.getItem(`dominevo:${lsKey}:lastFilters`)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const record: Record<string, unknown> = { ...parsed }
    const text = (key: string): string | undefined =>
      typeof record[key] === 'string' ? String(record[key]) : undefined
    return { addon: text('addon'), type: text('type'), role: text('role'), q: text('q') }
  } catch {
    return {}
  }
}

function writePersisted(lsKey: string, filters: PersistedFilters): void {
  try {
    localStorage.setItem(`dominevo:${lsKey}:lastFilters`, JSON.stringify(filters))
  } catch {
    /* quota: the URL still holds the filter */
  }
}

function readState(scope: DeviceFilterUrlScope, lsKey: string): DataTableFilterState {
  const params = new URLSearchParams(window.location.search)
  const ls = readPersisted(lsKey)
  const pick = (key: UrlParam, fallback: string | null | undefined): string | null =>
    params.get(paramName(scope, key)) ?? fallback ?? null
  return {
    search: pick('q', ls.q) ?? '',
    facets: [],
    groups: {
      [DEVICE_TABLE_TYPE_GROUP]: parseCsv(pick('type', ls.type)),
      [DEVICE_TABLE_ROLE_GROUP]: parseCsv(pick('role', ls.role)),
      [DEVICE_TABLE_INTEGRATION_GROUP]: parseCsv(pick('addon', ls.addon)),
    },
  }
}

function groupOf(state: DataTableFilterState, id: string): readonly string[] {
  return state.groups?.[id] ?? []
}

function writeUrl(scope: DeviceFilterUrlScope, state: DataTableFilterState): void {
  const params = new URLSearchParams(window.location.search)
  const set = (key: UrlParam, value: string): void => {
    if (value === '') params.delete(paramName(scope, key))
    else params.set(paramName(scope, key), value)
  }
  // A legacy `view` / `page` in the URL is dropped on the next write.
  params.delete(scope === 'root' ? 'view' : 'deviceView')
  params.delete(scope === 'root' ? 'page' : 'devicePage')
  set('addon', groupOf(state, DEVICE_TABLE_INTEGRATION_GROUP).join(','))
  set('type', groupOf(state, DEVICE_TABLE_TYPE_GROUP).join(','))
  set('role', groupOf(state, DEVICE_TABLE_ROLE_GROUP).join(','))
  set('q', state.search)
  const qs = params.toString()
  window.history.replaceState(
    null,
    '',
    qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
  )
}

export function useDeviceFilterUrlState(
  options: UseDeviceFilterUrlStateOptions,
): DataTableFilterControl {
  const { scope, lsKey } = options
  const [state, setState] = useState<DataTableFilterState>(() => readState(scope, lsKey))
  // Setters batched in one render see each other's writes: the URL is the source, not React state.
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    const onPop = (): void => {
      const next = readState(scope, lsKey)
      stateRef.current = next
      setState(next)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [scope, lsKey])

  const onChange = useCallback(
    (next: DataTableFilterState): void => {
      stateRef.current = next
      setState(next)
      writeUrl(scope, next)
      const joined = (id: string): string | null => {
        const values = groupOf(next, id)
        return values.length > 0 ? values.join(',') : null
      }
      writePersisted(lsKey, {
        addon: joined(DEVICE_TABLE_INTEGRATION_GROUP),
        type: joined(DEVICE_TABLE_TYPE_GROUP),
        role: joined(DEVICE_TABLE_ROLE_GROUP),
        q: next.search,
      })
    },
    [scope, lsKey],
  )

  return useMemo(() => ({ state, onChange }), [state, onChange])
}
