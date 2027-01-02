/**
 * The rows somebody marked as replaced (planning#1667), for every tile of the app: by hub and row
 * (a row names its device), so the same device number on another hub is not marked. A mark waits
 * for the device to report its new level and no longer than {@link REPLACE_CONFIRM_MS}: after it
 * the row is back to its value, said "not confirmed", and can be marked again. No web here.
 */

/**
 * How long a row says "sent". After a reset a provider reads the device again at once and ONE more
 * time, 60 to 90 s later; its next read is its ordinary one, up to an hour away. The tile itself
 * reads the hub every 30 s. Three minutes is the latest second read (90 s), two reads of the tile
 * after it, and half a minute to spare: a device that has not said so by then will not soon.
 */
export const REPLACE_CONFIRM_MS = 3 * 60_000

/** A row nobody reads any more (its tile was removed) is not "not confirmed" the next time it is low. */
export const UNCONFIRMED_KEPT_MS = 24 * 60 * 60_000

interface Mark {
  readonly hub: string
  readonly key: string
  readonly at: number
  readonly confirmed: 'waiting' | 'never'
}

export interface SentMarks {
  readonly sent: ReadonlySet<string>
  readonly unconfirmed: ReadonlySet<string>
}

const NONE: SentMarks = { sent: new Set(), unconfirmed: new Set() }

let marks: readonly Mark[] = []
let views: ReadonlyMap<string, SentMarks> = new Map()
const listeners = new Set<() => void>()

function keep(next: readonly Mark[]): void {
  marks = next
  const hubs = [...new Set(next.map((mark) => mark.hub))]
  const keysOf = (hub: string, confirmed: Mark['confirmed']): ReadonlySet<string> =>
    new Set(
      next.filter((mark) => mark.hub === hub && mark.confirmed === confirmed).map((m) => m.key),
    )
  views = new Map(
    hubs.map((hub) => [hub, { sent: keysOf(hub, 'waiting'), unconfirmed: keysOf(hub, 'never') }]),
  )
  for (const changed of listeners) changed()
}

export const subscribeSent = (changed: () => void): (() => void) => {
  listeners.add(changed)
  return () => void listeners.delete(changed)
}

/** The same object until a mark of any hub changes. */
export const marksOf = (hub: string): SentMarks => views.get(hub) ?? NONE

const others = (hub: string, key: string): readonly Mark[] =>
  marks.filter((mark) => mark.hub !== hub || mark.key !== key)

export const markSent = (hub: string, key: string, now: number): void =>
  keep([...others(hub, key), { hub, key, at: now, confirmed: 'waiting' }])

/** The hub did not say yes: the row can be marked again, and nothing is said of it. */
export const unmarkSent = (hub: string, key: string): void => keep(others(hub, key))

/** For the specs: nothing was marked. */
export const forgetSent = (): void => keep([])

/** What an answer of the hub says of a marked row. `unknown`: not read, or not by this tile. */
export type RowSeen = 'there' | 'gone' | 'unknown'

/** A row the hub no longer sends was done: the same item low again later is a new row. */
export function settleSent(hub: string, seen: (key: string) => RowSeen): void {
  const left = marks.filter((mark) => mark.hub !== hub || seen(mark.key) !== 'gone')
  if (left.length !== marks.length) keep(left)
}

/** When the next "sent" of this hub stops waiting; `null` when none waits. */
export function nextExpiry(hub: string): number | null {
  const waiting = marks.filter((mark) => mark.hub === hub && mark.confirmed === 'waiting')
  return waiting.length === 0
    ? null
    : Math.min(...waiting.map((mark) => mark.at)) + REPLACE_CONFIRM_MS
}

/** The device did not report in time: the mark stops waiting. */
export function expireSent(now: number): void {
  const due = (mark: Mark): boolean =>
    mark.confirmed === 'waiting' && now - mark.at >= REPLACE_CONFIRM_MS
  const old = (mark: Mark): boolean =>
    mark.confirmed === 'never' && now - mark.at >= REPLACE_CONFIRM_MS + UNCONFIRMED_KEPT_MS
  if (!marks.some((mark) => due(mark) || old(mark))) return
  keep(
    marks
      .filter((mark) => !old(mark))
      .map((mark) => (due(mark) ? { ...mark, confirmed: 'never' as const } : mark)),
  )
}
