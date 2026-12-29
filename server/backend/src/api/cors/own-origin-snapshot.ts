/**
 * own-origin-snapshot — the origins of the hub's OWN addresses, kept in memory
 * for the synchronous CORS verdict (D49 spirit: the gate reads state refreshed
 * off the request path, never a fallible read).
 *
 * The answer is the `local-network` palette (`getAddresses`), taken whole —
 * every row, role and listener origin (`advertisedHubOrigins`); nothing here
 * ranks it. It is refreshed
 *  - at boot (`refresh()`), once the capability is registered;
 *  - on every event that moves the palette (interfaces, tunnel, mesh);
 *  - lazily, when the verdict refused an origin (`noteMiss()`): a custom
 *    address or a role flag has no event. Rate-limited and never awaited — the
 *    refused request stays refused, the next one sees the new snapshot.
 *
 * One read runs at a time, and the next one starts at least `OWN_ORIGIN_READ_GAP_MS` after it ended:
 * a read may itself make a source tell a change. A `refresh()` in the meantime is served by one read
 * at the end of the gap, however many asked, so the last change is always read.
 *
 * A failed read changes nothing: the last snapshot stays.
 */
import { advertisedHubOrigins, EventCategory, type HubAddressBook } from '@dominevo/types'

/** The events that move the palette: interfaces, the public tunnel, the mesh. */
export const OWN_ORIGIN_REFRESH_CATEGORIES: readonly EventCategory[] = [
  EventCategory.LocalNetworkChanged,
  EventCategory.NetworkTunnelStarted,
  EventCategory.NetworkTunnelStopped,
  EventCategory.MeshNetworkChanged,
]

/** Minimum gap between two miss-triggered refreshes. */
export const OWN_ORIGIN_MISS_REFRESH_MS = 30_000

/** Minimum gap between the end of a read and the next one, whoever asks. */
export const OWN_ORIGIN_READ_GAP_MS = 3_000

export interface OwnOriginSnapshotDeps {
  /** The palette, or `null` while `local-network` is not registered. */
  readonly readBook: () => Promise<HubAddressBook | null>
  readonly now: () => number
  readonly logger: { warn(message: string, options?: { meta?: Record<string, unknown> }): void }
  readonly missRefreshMs?: number
}

export interface OwnOriginSnapshot {
  /** The current snapshot; the same array reference until it changes. */
  origins(): readonly string[]
  /** Re-read the palette, at once or at the end of the gap. Ends with that read. Never rejects. */
  refresh(): Promise<void>
  /** A verdict refused an origin: refresh in the background, rate-limited. */
  noteMiss(): void
}

export function createOwnOriginSnapshot(deps: OwnOriginSnapshotDeps): OwnOriginSnapshot {
  const gap = deps.missRefreshMs ?? OWN_ORIGIN_MISS_REFRESH_MS
  let current: readonly string[] = []
  let inFlight: Promise<void> | null = null
  /** The read that waits for the end of the gap. */
  let queued: Promise<void> | null = null
  let lastEndedAt = Number.NEGATIVE_INFINITY
  let lastAttemptAt = Number.NEGATIVE_INFINITY

  const run = async (): Promise<void> => {
    lastAttemptAt = deps.now()
    try {
      const book = await deps.readBook()
      if (book === null) return
      const next = [...advertisedHubOrigins(book)].sort()
      if (next.length === current.length && next.every((origin, i) => origin === current[i])) return
      current = next
    } catch (err) {
      deps.logger.warn('cors: could not read the hub address palette; keeping the last snapshot', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  const start = (): Promise<void> => {
    inFlight = run().then(() => {
      inFlight = null
      lastEndedAt = deps.now()
    })
    return inFlight
  }

  /** What is left of the gap; never more than all of it, also when the clock was set back. */
  const gapLeft = (): number =>
    Math.min(OWN_ORIGIN_READ_GAP_MS, Math.max(0, lastEndedAt + OWN_ORIGIN_READ_GAP_MS - deps.now()))

  const startAfterGap = async (running: Promise<void> | null): Promise<void> => {
    await running
    await new Promise<void>((resolve) => {
      setTimeout(resolve, gapLeft()).unref()
    })
    queued = null
    await start()
  }

  const refresh = (): Promise<void> => {
    if (queued !== null) return queued
    if (inFlight === null && gapLeft() === 0) return start()
    queued = startAfterGap(inFlight)
    return queued
  }

  return {
    origins: () => current,
    refresh,
    noteMiss() {
      if (inFlight !== null || queued !== null || deps.now() - lastAttemptAt < gap) return
      void refresh()
    },
  }
}
