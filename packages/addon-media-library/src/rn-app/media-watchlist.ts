/**
 * media-watchlist — the pure rules of "My list": which menu entry a poster
 * offers, how a toggle is applied to the cached answers (and undone when the
 * hub refuses it), when the cast row is drawn, and which facts the info sheet
 * lists. No React, no hub: the hooks and screens only wire these.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { formatDuration } from './media-progress.js'
import type {
  MediaCastMember,
  MediaItemDetails,
  MediaItemKind,
  MediaPerson,
} from './media-model.js'

export type WatchlistMenuEntry = 'add' | 'remove'

/** What a menu needs to put an item on the list or take it off. */
export interface WatchlistRef {
  readonly itemId: string
  readonly kind: MediaItemKind
  readonly on: boolean
}

/** The long-press entry for an item: series and movies only, an episode has none. */
export function watchlistMenuEntry(
  ref: Pick<WatchlistRef, 'kind' | 'on'>,
): WatchlistMenuEntry | null {
  if (ref.kind === 'episode') return null
  return ref.on ? 'remove' : 'add'
}

interface Listable {
  readonly id: string
  readonly kind: MediaItemKind
  readonly seriesId: string | null
  readonly watchlisted?: boolean
}

/** Only a series and a movie can be on My list; the hub refuses an album or a video. */
export function canWatchlist(kind: MediaItemKind): boolean {
  return kind === 'series' || kind === 'movie'
}

/**
 * What a poster's menu toggles: the item itself, or the series of an episode.
 * `series` is the series' own row once it has ANSWERED; `undefined` means not
 * loaded (or the read failed), and then no entry is offered at all — an unknown
 * state must never look like "not on the list".
 */
export function watchlistRefFor(
  item: Listable,
  series: { readonly watchlisted?: boolean } | undefined,
): WatchlistRef | null {
  if (item.kind === 'episode') {
    if (item.seriesId === null || series === undefined) return null
    return { itemId: item.seriesId, kind: 'series', on: series.watchlisted === true }
  }
  if (!canWatchlist(item.kind)) return null
  return { itemId: item.id, kind: item.kind, on: item.watchlisted === true }
}

/** The series ids behind a set of rows (episodes only): the home asks for each one's own state. */
export function episodeSeriesIds(
  rows: readonly { readonly kind: MediaItemKind; readonly seriesId: string | null }[],
): readonly string[] {
  return rows.flatMap((r) => (r.kind === 'episode' && r.seriesId !== null ? [r.seriesId] : []))
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isListable(v: unknown): v is Record<string, unknown> & { readonly id: string } {
  return isRecord(v) && typeof v.id === 'string' && typeof v.kind === 'string'
}

/**
 * The cached answer with `itemId` stamped on or off. Reads the shapes the media
 * hooks cache (a row, a list of rows, a page, a continue entry); anything else
 * comes back untouched, the SAME reference so nothing re-renders.
 */
export function stampWatchlisted(data: unknown, itemId: string, on: boolean): unknown {
  if (Array.isArray(data)) {
    let changed = false
    const next = data.map((row: unknown) => {
      const stamped = stampWatchlisted(row, itemId, on)
      if (stamped !== row) changed = true
      return stamped
    })
    return changed ? next : data
  }
  if (!isRecord(data)) return data
  if (isListable(data)) {
    if (data.id !== itemId || data.watchlisted === on) return data
    return { ...data, watchlisted: on }
  }
  let out: Record<string, unknown> | null = null
  for (const key of ['items', 'item'] as const) {
    if (!(key in data)) continue
    const stamped = stampWatchlisted(data[key], itemId, on)
    if (stamped !== data[key]) out = { ...(out ?? data), [key]: stamped }
  }
  return out ?? data
}

/** The My list answer once `itemId` left it. */
export function dropFromWatchlist(data: unknown, itemId: string): unknown {
  if (!isRecord(data) || !Array.isArray(data.items)) return data
  const items = data.items.filter((row: unknown) => !(isListable(row) && row.id === itemId))
  if (items.length === data.items.length) return data
  const total = typeof data.total === 'number' ? Math.max(0, data.total - 1) : items.length
  return { ...data, items, total }
}

export interface WatchlistKeys {
  /** Every media read: the toggle is stamped on the ones that carry the item. */
  readonly all: QueryKey
  /** The My list answers: a removal drops the row at once. */
  readonly list: QueryKey
}

/** The live flag of `itemId` in whatever the cache holds, or `null` when no cached row says. */
export function liveWatchlisted(
  client: QueryClient,
  key: QueryKey,
  itemId: string,
): boolean | null {
  for (const [, data] of client.getQueriesData({ queryKey: key })) {
    const found = findFlag(data, itemId)
    if (found !== null) return found
  }
  return null
}

function findFlag(data: unknown, itemId: string): boolean | null {
  if (Array.isArray(data)) {
    for (const row of data) {
      const f = findFlag(row, itemId)
      if (f !== null) return f
    }
    return null
  }
  if (!isRecord(data)) return null
  if (isListable(data))
    return data.id === itemId && typeof data.watchlisted === 'boolean' ? data.watchlisted : null
  for (const key of ['items', 'item'] as const) {
    if (!(key in data)) continue
    const f = findFlag(data[key], itemId)
    if (f !== null) return f
  }
  return null
}

interface RemovedRow {
  readonly key: QueryKey
  readonly row: unknown
  readonly index: number
}

function reinsertRow(data: unknown, row: unknown, index: number): unknown {
  if (!isRecord(data) || !Array.isArray(data.items)) return data
  const id = isListable(row) ? row.id : null
  if (id === null || data.items.some((r: unknown) => isListable(r) && r.id === id)) return data
  const items = [...data.items]
  items.splice(Math.min(index, items.length), 0, row)
  return { ...data, items, total: typeof data.total === 'number' ? data.total + 1 : items.length }
}

const inFlight = new WeakMap<QueryClient, Set<string>>()

/** `busy`: a write for this item is still in flight and this tap was ignored. */
export type WatchlistOutcome = 'held' | 'failed' | 'busy'

/**
 * Flip the list state optimistically, run the hub write, and undo ONLY this
 * item's flag and its My list row when the write fails — a progress change
 * that landed meanwhile survives. One write per item at a time: a second tap
 * while one is in flight is ignored. Every media answer is re-asked after.
 */
export async function toggleWatchlistOptimistically(
  client: QueryClient,
  keys: WatchlistKeys,
  itemId: string,
  on: boolean,
  write: () => Promise<boolean>,
): Promise<WatchlistOutcome> {
  const pending = inFlight.get(client) ?? new Set<string>()
  inFlight.set(client, pending)
  if (pending.has(itemId)) return 'busy'
  pending.add(itemId)
  try {
    await client.cancelQueries({ queryKey: keys.all })
    const previous = liveWatchlisted(client, keys.all, itemId) ?? !on
    const removed: RemovedRow[] = []
    if (!on) {
      for (const [key, data] of client.getQueriesData({ queryKey: keys.list })) {
        if (!isRecord(data) || !Array.isArray(data.items)) continue
        const index = data.items.findIndex((r: unknown) => isListable(r) && r.id === itemId)
        if (index >= 0) removed.push({ key, row: data.items[index], index })
      }
    }
    client.setQueriesData({ queryKey: keys.all }, (data: unknown) =>
      stampWatchlisted(data, itemId, on),
    )
    if (!on)
      client.setQueriesData({ queryKey: keys.list }, (data: unknown) =>
        dropFromWatchlist(data, itemId),
      )
    try {
      await write()
      return 'held'
    } catch {
      client.setQueriesData({ queryKey: keys.all }, (data: unknown) =>
        stampWatchlisted(data, itemId, previous),
      )
      for (const r of removed)
        client.setQueryData(r.key, (data: unknown) => reinsertRow(data, r.row, r.index))
      return 'failed'
    }
  } finally {
    pending.delete(itemId)
    void client.invalidateQueries({ queryKey: keys.all })
  }
}

/** The cast row is drawn only when the hub knows a cast. */
export function castRowVisible(details: MediaItemDetails | null | undefined): boolean {
  return details !== null && details !== undefined && details.cast.length > 0
}

/** Up to two letters for a round photo without a picture. */
export function castInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0)
  if (words.length === 0) return ''
  const first = words[0]!
  const last = words.length > 1 ? words[words.length - 1]! : ''
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase()
}

export type DetailFactKey = 'genres' | 'creators' | 'directors' | 'writers'

export interface DetailFact {
  readonly key: DetailFactKey
  readonly value: string
}

function names(people: readonly MediaPerson[]): string {
  return people.map((p) => p.name).join(', ')
}

/** The rating and the running time of the info sheet's meta line: the file's length, else the source's. */
export function ratingAndRuntime(
  details: MediaItemDetails | null | undefined,
  durationMs: number | null,
): readonly string[] {
  const minutes = details?.runtimeMinutes ?? 0
  const runtimeMs = durationMs ?? (minutes > 0 ? minutes * 60_000 : null)
  return [
    details?.certification?.trim() ?? '',
    runtimeMs === null ? '' : formatDuration(runtimeMs),
  ].filter((part) => part.length > 0)
}

/** The facts the info sheet lists, in order; an empty one is not listed. */
export function detailFacts(details: MediaItemDetails | null | undefined): readonly DetailFact[] {
  if (details === null || details === undefined) return []
  const all: readonly DetailFact[] = [
    { key: 'genres', value: details.genres.join(', ') },
    { key: 'creators', value: names(details.creators) },
    { key: 'directors', value: names(details.directors) },
    { key: 'writers', value: names(details.writers) },
  ]
  return all.filter((f) => f.value.trim().length > 0)
}

export type { MediaCastMember }
