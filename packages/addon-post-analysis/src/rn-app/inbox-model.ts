/**
 * inbox-model — the History tab's pure half (planning#1426): the filters and the request the hub answers, the
 * cursor paging, the optimistic mark / delete with their rollback, the unread counts, the day grouping, the
 * selection and the `delivery:<ref>` launch target. No React, no host module. Every filter is sent to the hub; a
 * loaded page is never trimmed on the phone.
 */
import type { InboxEntry } from './inbox-schemas.js'

// ── Filters ─────────────────────────────────────────────────────────────────

export type InboxPeriod = 'always' | 'today' | 'week' | 'month' | 'custom'
export type InboxOrder = 'newest' | 'oldest'

export interface InboxFilters {
  /** One group at a time; `null` is "All". */
  readonly groupId: string | null
  readonly unread: boolean
  readonly withMedia: boolean
  readonly critical: boolean
  readonly search: string
  readonly period: InboxPeriod
  /** Start of the first / last local day of a custom range (epoch ms). */
  readonly customFrom: number | null
  readonly customTo: number | null
  readonly order: InboxOrder
}

export const DEFAULT_INBOX_FILTERS: InboxFilters = {
  groupId: null,
  unread: false,
  withMedia: false,
  critical: false,
  search: '',
  period: 'always',
  customFrom: null,
  customTo: null,
  order: 'newest',
}

export const INBOX_PAGE_SIZE = 20
const SEARCH_MAX = 200
const DAY_MS = 86_400_000

function startOfDay(at: number): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** The inclusive fire-time bounds a period names, on the local calendar (the week starts on Monday). */
export function periodBounds(
  filters: InboxFilters,
  now: number,
): { readonly since?: number; readonly until?: number } {
  switch (filters.period) {
    case 'always':
      return {}
    case 'today':
      return { since: startOfDay(now) }
    case 'week': {
      const day = startOfDay(now)
      const sinceMonday = (new Date(day).getDay() + 6) % 7
      const d = new Date(day)
      return { since: new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday).getTime() }
    }
    case 'month': {
      const d = new Date(now)
      return { since: new Date(d.getFullYear(), d.getMonth(), 1).getTime() }
    }
    case 'custom': {
      const { customFrom, customTo } = filters
      const bounds: { since?: number; until?: number } = {}
      if (customFrom !== null) bounds.since = customFrom
      if (customTo !== null) {
        const d = new Date(customTo)
        bounds.until = new Date(
          d.getFullYear(),
          d.getMonth(),
          d.getDate(),
          23,
          59,
          59,
          999,
        ).getTime()
      }
      return bounds
    }
  }
}

/** The `getOwnHistory` input for these filters: only what the person chose, nothing else. */
export function buildInboxQuery(
  filters: InboxFilters,
  cursor: string | null,
  now: number,
  limit: number = INBOX_PAGE_SIZE,
): Readonly<Record<string, unknown>> {
  const query: Record<string, unknown> = { limit }
  if (cursor !== null) query['cursor'] = cursor
  if (filters.groupId !== null) query['groupId'] = filters.groupId
  if (filters.unread) query['unread'] = true
  if (filters.withMedia) query['withMedia'] = true
  if (filters.critical) query['critical'] = true
  const search = filters.search.trim().slice(0, SEARCH_MAX)
  if (search !== '') query['search'] = search
  const { since, until } = periodBounds(filters, now)
  if (since !== undefined) query['since'] = since
  if (until !== undefined) query['until'] = until
  if (filters.order === 'oldest') query['order'] = 'oldest'
  return query
}

/** Identifies the question the hub is asked (a cursor is valid only for the filters it was issued for). */
export function inboxQueryKey(filters: InboxFilters): string {
  return JSON.stringify([
    filters.groupId,
    filters.unread,
    filters.withMedia,
    filters.critical,
    filters.search.trim(),
    filters.period,
    filters.customFrom,
    filters.customTo,
    filters.order,
  ])
}

/** How many filters of the sheet are not at their default (the number on the filter button). */
export function sheetFilterCount(filters: InboxFilters): number {
  return [
    filters.unread,
    filters.withMedia,
    filters.critical,
    filters.period !== DEFAULT_INBOX_FILTERS.period,
    filters.order !== DEFAULT_INBOX_FILTERS.order,
  ].filter(Boolean).length
}

/** The sheet's filters at their default; the group and the search are not the sheet's. */
export function resetSheet(filters: InboxFilters): InboxFilters {
  return { ...DEFAULT_INBOX_FILTERS, groupId: filters.groupId, search: filters.search }
}

/** True when anything narrows the list: it decides "no notifications" versus "nothing matches". */
export function hasActiveFilter(filters: InboxFilters): boolean {
  return filters.groupId !== null || filters.search.trim() !== '' || sheetFilterCount(filters) > 0
}

// ── Cursor paging ───────────────────────────────────────────────────────────

export interface InboxPaging {
  readonly entries: readonly InboxEntry[]
  readonly nextCursor: string | null
  /** The first page of the current filters. */
  readonly phase: 'loading' | 'ready' | 'failed'
  /** The next, older page. */
  readonly more: 'idle' | 'loading' | 'failed'
}

export const INITIAL_PAGING: InboxPaging = {
  entries: [],
  nextCursor: null,
  phase: 'loading',
  more: 'idle',
}

interface LoadedPage {
  readonly entries: readonly InboxEntry[]
  readonly nextCursor?: string | undefined
}

export function pagingLoaded(
  prev: InboxPaging,
  page: LoadedPage,
  mode: 'replace' | 'append',
): InboxPaging {
  const base = mode === 'replace' ? [] : prev.entries
  const seen = new Set(base.map((e) => e.id))
  const entries = [...base, ...page.entries.filter((e) => !seen.has(e.id))]
  return { entries, nextCursor: page.nextCursor ?? null, phase: 'ready', more: 'idle' }
}

export function pagingFailed(prev: InboxPaging, which: 'first' | 'more'): InboxPaging {
  return which === 'first'
    ? { ...prev, entries: [], nextCursor: null, phase: 'failed', more: 'idle' }
    : { ...prev, more: 'failed' }
}

export type InboxView = 'loading' | 'failed' | 'empty' | 'list' | 'keep-loading'

/**
 * What the screen shows. An empty page that still has a cursor is "keep loading": the hub may have filtered
 * the whole page away, so it is never "no results" until the cursor runs out.
 */
export function inboxView(p: InboxPaging): InboxView {
  if (p.phase === 'loading') return 'loading'
  if (p.phase === 'failed') return 'failed'
  if (p.entries.length > 0) return 'list'
  if (p.nextCursor === null) return 'empty'
  return p.more === 'failed' ? 'failed' : 'keep-loading'
}

/** True when the next page should be fetched without the person asking (an empty page with a cursor). */
export function mustKeepLoading(p: InboxPaging): boolean {
  return inboxView(p) === 'keep-loading' && p.more === 'idle'
}

// ── Optimistic writes ───────────────────────────────────────────────────────

export function setRead(
  entries: readonly InboxEntry[],
  ids: readonly string[],
  read: boolean,
): { readonly entries: readonly InboxEntry[]; readonly changed: readonly InboxEntry[] } {
  const named = new Set(ids)
  const changed: InboxEntry[] = []
  const next = entries.map((e) => {
    if (!named.has(e.id) || (e.read === true) === read) return e
    changed.push(e)
    return { ...e, read }
  })
  return { entries: next, changed }
}

export function removeEntries(
  entries: readonly InboxEntry[],
  ids: readonly string[],
): { readonly entries: readonly InboxEntry[]; readonly removed: readonly InboxEntry[] } {
  const named = new Set(ids)
  return {
    entries: entries.filter((e) => !named.has(e.id)),
    removed: entries.filter((e) => named.has(e.id)),
  }
}

/** The entries whose read flag differs from `read`, judged on the entries themselves (one opened by a link is not in the list). */
export function flippedBy(entries: readonly InboxEntry[], read: boolean): readonly InboxEntry[] {
  return entries.filter((e) => (e.read === true) !== read)
}

/** A rollback only touches the list it was taken from: a list whose filters changed meanwhile is left alone. */
export function restoreIfCurrent(
  entries: readonly InboxEntry[],
  removed: readonly InboxEntry[],
  order: InboxOrder,
  issuedKey: string,
  currentKey: string,
): readonly InboxEntry[] {
  return issuedKey === currentKey ? restoreEntries(entries, removed, order) : entries
}

/** Puts removed rows back in the list's own order (by fire time, then id). */
export function restoreEntries(
  entries: readonly InboxEntry[],
  removed: readonly InboxEntry[],
  order: InboxOrder,
): readonly InboxEntry[] {
  const sign = order === 'newest' ? -1 : 1
  return [...entries, ...removed].sort(
    (a, b) => sign * (a.at - b.at) || (a.id < b.id ? -sign : sign),
  )
}

// ── Unread counts ───────────────────────────────────────────────────────────

export type InboxUnread =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready'
      readonly total: number
      readonly groups: readonly {
        readonly groupId: string
        readonly name: string
        readonly unread: number
      }[]
    }

/** The count of a group (`null` = All); `null` when it is not known: a failed read is never 0. */
export function groupUnread(unread: InboxUnread, groupId: string | null): number | null {
  if (unread.kind !== 'ready') return null
  if (groupId === null) return unread.total
  return unread.groups.find((g) => g.groupId === groupId)?.unread ?? null
}

/** The counts after `entries` flipped by `delta` (-1: read, +1: unread). Unknown stays unknown. */
export function unreadAfter(
  unread: InboxUnread,
  entries: readonly InboxEntry[],
  delta: -1 | 1,
): InboxUnread {
  if (unread.kind !== 'ready') return unread
  const bump = (n: number, by: number): number => Math.max(0, n + by * delta)
  const perGroup = new Map<string, number>()
  for (const e of entries) {
    if (e.group !== undefined) perGroup.set(e.group.id, (perGroup.get(e.group.id) ?? 0) + 1)
  }
  return {
    kind: 'ready',
    total: bump(unread.total, entries.length),
    groups: unread.groups.map((g) => ({
      ...g,
      unread: bump(g.unread, perGroup.get(g.groupId) ?? 0),
    })),
  }
}

// ── Days and selection ──────────────────────────────────────────────────────

export interface InboxDay {
  readonly key: string
  readonly kind: 'today' | 'yesterday' | 'date'
  /** Start of the local day (epoch ms), for the date label. */
  readonly at: number
  readonly entries: readonly InboxEntry[]
}

export function groupByDay(entries: readonly InboxEntry[], now: number): readonly InboxDay[] {
  const today = startOfDay(now)
  const days: { key: string; kind: InboxDay['kind']; at: number; entries: InboxEntry[] }[] = []
  for (const e of entries) {
    const at = startOfDay(e.at)
    const key = String(at)
    const last = days[days.length - 1]
    if (last !== undefined && last.key === key) {
      last.entries.push(e)
      continue
    }
    const kind =
      at === today ? 'today' : Math.abs(today - at - DAY_MS) < DAY_MS / 2 ? 'yesterday' : 'date'
    days.push({ key, kind, at, entries: [e] })
  }
  return days
}

export function toggleSelected(selected: readonly string[], id: string): readonly string[] {
  return selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
}

// ── Launch target ───────────────────────────────────────────────────────────

const DELIVERY_PREFIX = 'delivery:'

/** The `dlv_` reference of a `delivery:<ref>` open target; `null` for any other target. */
export function parseDeliveryTarget(target: string | undefined): string | null {
  if (target === undefined || !target.startsWith(DELIVERY_PREFIX)) return null
  const ref = target.slice(DELIVERY_PREFIX.length).trim()
  return ref === '' || ref.length > 128 ? null : ref
}

/** One opened entry: asking, found, not (any more) the person's, or the read failed. */
export type EntryLookup =
  | { readonly kind: 'loading' }
  | { readonly kind: 'found'; readonly entry: InboxEntry }
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed'; readonly message: string }

// ── Custom dates ────────────────────────────────────────────────────────────

/** `YYYY-MM-DD` to the start of that local day; `null` for a text that is not a real date. */
export function parseIsoDay(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim())
  if (m === null) return null
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const d = new Date(year, month - 1, day)
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day
    ? d.getTime()
    : null
}

export function formatIsoDay(at: number | null): string {
  if (at === null) return ''
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export type CustomRangeError = 'invalid-from' | 'invalid-to' | 'order'

/**
 * The filters for what the two date fields hold. A text that is not a day, or an end before the start, is an error
 * and the filters stay as they were: a range that does not parse never turns into an unbounded query.
 */
export function applyCustomRange(
  filters: InboxFilters,
  fromText: string,
  toText: string,
): { readonly filters: InboxFilters; readonly error: CustomRangeError | null } {
  const from = parseIsoDay(fromText)
  const to = parseIsoDay(toText)
  if (fromText.trim() !== '' && from === null) return { filters, error: 'invalid-from' }
  if (toText.trim() !== '' && to === null) return { filters, error: 'invalid-to' }
  if (from !== null && to !== null && from > to) return { filters, error: 'order' }
  if (from === null && to === null) {
    return {
      filters: { ...filters, period: 'always', customFrom: null, customTo: null },
      error: null,
    }
  }
  return { filters: { ...filters, period: 'custom', customFrom: from, customTo: to }, error: null }
}
