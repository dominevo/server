/**
 * inbox-read-on-view — an entry that was shown on screen becomes read (planning#1600). The pure half: which ids
 * were seen, when they are sent and what comes back when the hub says no. No React, no host module.
 *
 * The rule. While the person scrolls, every entry that stayed in view for {@link READ_DWELL_MS} without a break is
 * collected; one second after the last movement they are marked together. A row that a fast scroll carried across the
 * screen is not. The time is measured here, per row, from what the list reports as in view: a list's own "minimum view
 * time" is too short to tell the two apart, and it is not the same on every platform. A list that opens and is only looked at marks nothing, unless it is SHORTER
 * than the screen: it can never be scrolled, so there "seen" is two uninterrupted seconds in view, with the app in
 * the foreground and nothing drawn over the list.
 *
 * What is never sent: an entry already read, one the person marked unread by hand in this visit, anything while
 * they are selecting. What was collected is sent at once when the list closes, its filters change or the app
 * leaves the screen. A batch the hub refused goes back among the collected and waits for the next movement.
 */
import type { NC_OWN_INBOX_IDS_MAX } from '@dominevo/types'
import type { InboxEntry } from './inbox-schemas.js'

/** The most ids one `markOwnRead` names: the hub's own bound, pinned by its type. */
export const READ_BATCH_MAX: typeof NC_OWN_INBOX_IDS_MAX = 200
export const READ_SETTLE_MS = 1_000
/** In view this long is seen. Under the settle time, so what stands where the list stopped has always been there enough. */
export const READ_DWELL_MS = 800
export const SHORT_LIST_DWELL_MS = 2_000
/** On the web there is no drag to hear: a list moved this far was moved by the person, not by a reflow. */
export const WEB_SCROLL_MIN_PX = 40

// ── What was seen ───────────────────────────────────────────────────────────

export interface SeenState {
  /** In view now, and since when without a break. */
  readonly since: ReadonlyMap<string, number>
  /** Collected and not sent yet. */
  readonly pending: ReadonlySet<string>
  /** The person moved the list since the last batch. */
  readonly scrolled: boolean
  /** Marked unread by hand in this visit: left alone until the tab closes. */
  readonly kept: ReadonlySet<string>
  /** Already sent in this visit: a list read before the mark landed must not count them twice. */
  readonly sent: ReadonlySet<string>
}

export const NOTHING_SEEN: SeenState = {
  since: new Map(),
  pending: new Set(),
  scrolled: false,
  kept: new Set(),
  sent: new Set(),
}

const union = (a: ReadonlySet<string>, b: Iterable<string>): ReadonlySet<string> =>
  new Set([...a, ...b])
const without = (a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> =>
  new Set([...a].filter((id) => !b.has(id)))

/** What has been in view long enough joins the collected, if the person moved the list. */
export function seenLongEnough(state: SeenState, now: number): SeenState {
  if (!state.scrolled) return state
  const seen = [...state.since].filter(([, at]) => now - at >= READ_DWELL_MS).map(([id]) => id)
  return { ...state, pending: union(state.pending, seen) }
}

/** Another set is in view: what stays keeps its start, what comes (back) starts now. */
export function seenVisible(state: SeenState, visible: readonly string[], now: number): SeenState {
  return { ...state, since: new Map(visible.map((id) => [id, state.since.get(id) ?? now])) }
}

/** The time starts again for everything in view: until now the list could not be looked at. */
export function seenAgain(state: SeenState, now: number): SeenState {
  return { ...state, since: new Map([...state.since.keys()].map((id) => [id, now])) }
}

export function keptUnread(state: SeenState, ids: readonly string[]): SeenState {
  const kept = union(state.kept, ids)
  return { ...state, kept, pending: without(state.pending, kept) }
}

/** The collected entries that are still unread, in batches the hub accepts; the collection starts again. */
export function takeBatches(
  state: SeenState,
  entries: readonly InboxEntry[],
): { readonly state: SeenState; readonly batches: readonly (readonly InboxEntry[])[] } {
  const due = entries.filter(
    (e) =>
      e.read === false && state.pending.has(e.id) && !state.kept.has(e.id) && !state.sent.has(e.id),
  )
  const batches = Array.from({ length: Math.ceil(due.length / READ_BATCH_MAX) }, (_, i) =>
    due.slice(i * READ_BATCH_MAX, (i + 1) * READ_BATCH_MAX),
  )
  return {
    state: {
      ...state,
      pending: new Set(),
      scrolled: false,
      sent: union(
        state.sent,
        due.map((e) => e.id),
      ),
    },
    batches,
  }
}

/** A refused batch: collected again, except what the person marked unread meanwhile. */
export function giveBack(state: SeenState, ids: readonly string[]): SeenState {
  const back = new Set(ids)
  return {
    ...state,
    sent: without(state.sent, back),
    pending: union(state.pending, without(back, state.kept)),
  }
}

// ── When it is sent ─────────────────────────────────────────────────────────

export interface ReadOnViewPorts {
  /** The entries of the list on screen, as last drawn. */
  readonly entries: () => readonly InboxEntry[]
  /** Marks one batch read; `false` when the hub refused it. */
  readonly send: (entries: readonly InboxEntry[]) => Promise<boolean>
  /** Scrolling is heard only as positions (the web), never as a drag. */
  readonly positionsOnly: boolean
}

/** What surrounds the list. */
export interface ListSurroundings {
  /** The app is the one on screen, in the foreground. */
  readonly active: boolean
  /** The person is choosing entries: nothing is collected and nothing is sent. */
  readonly selecting: boolean
  /** A sheet or a menu is drawn over the list. */
  readonly covered: boolean
}

export interface ReadOnView {
  readonly visible: (ids: readonly string[]) => void
  readonly dragged: () => void
  readonly scrolledTo: (y: number) => void
  /** The whole list fits on the screen and there is no older page. */
  readonly fits: (fits: boolean) => void
  readonly surroundings: (next: ListSurroundings) => void
  readonly keepUnread: (ids: readonly string[]) => void
  /** Sends what is collected now. */
  readonly flush: () => void
  /** The list closes or its question changes: what is collected goes, and the next list starts clean. */
  readonly leave: () => void
}

export function createReadOnView(ports: ReadOnViewPorts): ReadOnView {
  let state = NOTHING_SEEN
  let around: ListSurroundings = { active: true, selecting: false, covered: false }
  let short = false
  let y = 0
  let restY = 0
  /** The list can be looked at: on screen, uncovered, and not being chosen from. */
  const watched = (at: ListSurroundings): boolean => at.active && !at.selecting && !at.covered
  const collect = (): void => {
    if (watched(around)) state = seenLongEnough(state, Date.now())
  }
  let settle: ReturnType<typeof setTimeout> | null = null
  let dwell: ReturnType<typeof setTimeout> | null = null

  const stop = (timer: ReturnType<typeof setTimeout> | null): null => {
    if (timer !== null) clearTimeout(timer)
    return null
  }

  const flush = (): void => {
    if (around.selecting) return
    settle = stop(settle)
    restY = y
    collect()
    const taken = takeBatches(state, ports.entries())
    state = taken.state
    for (const batch of taken.batches) {
      // All batches leave now, so nothing is written after the list closed.
      void ports.send(batch).then((ok) => {
        if (!ok)
          state = giveBack(
            state,
            batch.map((e) => e.id),
          )
      })
    }
  }

  const armSettle = (): void => {
    settle = stop(settle)
    if (!around.selecting) settle = setTimeout(flush, READ_SETTLE_MS)
  }

  const armDwell = (): void => {
    dwell = stop(dwell)
    if (!short || !around.active || around.selecting || around.covered) return
    if (state.since.size === 0) return
    dwell = setTimeout(() => {
      state = { ...state, scrolled: true }
      flush()
    }, SHORT_LIST_DWELL_MS)
  }

  const moved = (): void => {
    if (around.selecting) return
    state = { ...state, scrolled: true }
    armSettle()
  }

  return {
    visible: (ids) => {
      collect()
      state = seenVisible(state, ids, Date.now())
      if (state.scrolled) armSettle()
      armDwell()
    },
    dragged: moved,
    scrolledTo: (next) => {
      y = next
      // The end of a fling still moves the list: the second starts after the last of it.
      if (state.scrolled || (ports.positionsOnly && Math.abs(y - restY) >= WEB_SCROLL_MIN_PX)) {
        moved()
      }
    },
    fits: (next) => {
      if (next === short) return
      short = next
      armDwell()
    },
    surroundings: (next) => {
      const before = around
      if (
        before.active === next.active &&
        before.selecting === next.selecting &&
        before.covered === next.covered
      ) {
        return
      }
      collect()
      around = next
      if (watched(next) && !watched(before)) state = seenAgain(state, Date.now())
      if (next.selecting) {
        settle = stop(settle)
        state = { ...state, scrolled: false }
        restY = y
      } else if (before.active && !next.active) flush()
      else if (before.selecting) {
        restY = y
        if (state.pending.size > 0) armSettle()
      }
      armDwell()
    },
    keepUnread: (ids) => {
      state = keptUnread(state, ids)
    },
    flush,
    leave: () => {
      flush()
      settle = stop(settle)
      dwell = stop(dwell)
      state = { ...state, since: new Map(), scrolled: false }
      short = false
      y = 0
      restY = 0
    },
  }
}
