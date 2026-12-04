/**
 * device-search — the hub's `deviceManager.search` as the device picker reads it: a debounced text
 * search paged by cursor, and a by-id resolve for the chips of a stored selection.
 */
import { useEffect, useMemo, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import type { DeviceSearchInput, DeviceSearchItem, DeviceSearchResult } from '@dominevo/types'
import { useNcRead } from '../nc-api.js'
import { mergePages } from '../form/device-value-picker-model.js'
import { useDebouncedValue } from './editor-data.js'

export const SEARCH_DEBOUNCE_MS = 250

export type DeviceSearchQuery = Omit<DeviceSearchInput, 'cursor' | 'ids'>

function isRecord(raw: unknown): raw is Readonly<Record<string, unknown>> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
}

/** The answer's shape, checked the way the viewer checks it (the hub's schema is the authority). */
export function isDeviceSearchResult(raw: unknown): raw is DeviceSearchResult {
  if (!isRecord(raw)) return false
  const facets = raw.facets
  return (
    Array.isArray(raw.items) &&
    Array.isArray(raw.suggested) &&
    Array.isArray(raw.missingIds) &&
    typeof raw.total === 'number' &&
    typeof raw.compatibleTotal === 'number' &&
    typeof raw.fleetTotal === 'number' &&
    typeof raw.hiddenIncompatible === 'number' &&
    isRecord(facets) &&
    Array.isArray(facets.locations) &&
    Array.isArray(facets.integrations) &&
    Array.isArray(facets.types)
  )
}

async function search(
  client: ReturnType<typeof useCapClient>,
  input: DeviceSearchInput,
): Promise<DeviceSearchResult> {
  const raw = await client.query('deviceManager', 'search', { ...input })
  if (!isDeviceSearchResult(raw)) throw new Error('device search unreadable')
  return raw
}

export interface DeviceValueSearch {
  readonly items: readonly DeviceSearchItem[]
  readonly isPending: boolean
  readonly isError: boolean
  readonly hasMore: boolean
  readonly isFetchingMore: boolean
  readonly fetchMore: () => void
  readonly retry: () => void
}

/** The text search, first page on a keystroke (debounced), further pages on demand. */
export function useDeviceValueSearch(text: string, base: DeviceSearchQuery): DeviceValueSearch {
  const client = useCapClient()
  const debounced = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS)
  const query: DeviceSearchQuery = useMemo(
    () => ({ ...base, ...(debounced.length > 0 ? { text: debounced } : {}) }),
    [base, debounced],
  )
  const key = `editor:device-search:${JSON.stringify(query)}`
  const first = useNcRead(key, () => search(client, query))
  const [more, setMore] = useState<readonly DeviceSearchResult[]>([])
  const [fetching, setFetching] = useState(false)
  useEffect(() => setMore([]), [key])
  const pages = useMemo(
    () => (first.data === undefined ? [] : [first.data, ...more]),
    [first.data, more],
  )
  const last = pages[pages.length - 1]
  const cursor = last?.nextCursor ?? null
  return {
    items: useMemo(() => mergePages(pages), [pages]),
    isPending: first.data === undefined && first.error === null,
    isError: first.error !== null && first.data === undefined,
    hasMore: cursor !== null,
    isFetchingMore: fetching,
    fetchMore: () => {
      if (cursor === null || fetching) return
      setFetching(true)
      search(client, { ...query, cursor }).then(
        (page) => {
          setMore((current) => [...current, page])
          setFetching(false)
        },
        () => setFetching(false),
      )
    },
    retry: first.reload,
  }
}

export interface ResolvedDevices {
  readonly result: DeviceSearchResult | undefined
  readonly isError: boolean
}

/** The stored selection resolved by id, for its chips. */
export function useResolvedDevices(
  ids: readonly number[],
  requires: DeviceSearchInput['requires'],
): ResolvedDevices {
  const client = useCapClient()
  const sorted = [...new Set(ids)].sort((a, b) => a - b)
  const key =
    sorted.length === 0
      ? null
      : `editor:device-resolve:${sorted.join(',')}:${JSON.stringify(requires ?? null)}`
  const read = useNcRead(key, () =>
    search(client, {
      ids: sorted,
      ...(requires !== undefined ? { requires } : {}),
      limit: Math.min(Math.max(sorted.length, 1), 200),
    }),
  )
  return { result: read.data, isError: read.error !== null && read.data === undefined }
}
