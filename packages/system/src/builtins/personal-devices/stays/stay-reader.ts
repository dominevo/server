/**
 * The stays of a window from the saved rows and the trail after them (D1250). Without rows, and
 * for the part of a window before the first one, they are computed from the trail alone.
 */
import {
  clusterStays,
  distanceM,
  type RawStay,
  STAY_MIN_HOLD_MS,
  STAY_MIN_RADIUS_M,
  type StayWindow,
  type TrailFix,
} from './stay-clustering.js'
import type { SavedStay, SavedStayReader } from './stay-store.js'
import { type ReadCoordinate, readTail, readTrail } from './stay-trail.js'

/** A stay as the window shows it, and the row that holds its address when there is one. */
export interface ReadStay {
  readonly stay: RawStay
  readonly saved: SavedStay | null
}

export interface StayReading {
  readonly stays: readonly ReadStay[]
  /** The newest position known; null = none at all. */
  readonly lastFix: TrailFix | null
  readonly truncated: boolean
}

function samePlace(a: Pick<RawStay, 'lat' | 'lon'>, b: Pick<RawStay, 'lat' | 'lon'>): boolean {
  return distanceM(a.lat, a.lon, b.lat, b.lon) <= STAY_MIN_RADIUS_M
}

function rowStay(row: SavedStay): ReadStay {
  const { endMs, lat, lon, fixCount, startClipped } = row.body
  return {
    stay: {
      startMs: row.startMs,
      endMs,
      lat,
      lon,
      fixCount,
      startsBeforeWindow: startClipped,
      endsAfterWindow: false,
    },
    saved: row,
  }
}

/** A stay cut to the window, or nothing when too little of it is inside. */
function clipped(read: ReadStay, window: StayWindow): ReadStay[] {
  const { stay } = read
  const startMs = Math.max(stay.startMs, window.sinceMs)
  const endsAfter = stay.endMs !== null && stay.endMs > window.untilMs
  const endMs = endsAfter ? window.untilMs : stay.endMs
  if ((endMs ?? window.nowMs) - startMs < STAY_MIN_HOLD_MS) return []
  return [
    {
      ...read,
      stay: {
        ...stay,
        startMs,
        endMs,
        startsBeforeWindow: stay.startsBeforeWindow || stay.startMs < window.sinceMs,
        endsAfterWindow: stay.endsAfterWindow || endsAfter,
      },
    },
  ]
}

/** The stay before the first row runs into it when that row starts where the first run did. */
function joined(head: readonly ReadStay[], rest: readonly ReadStay[]): readonly ReadStay[] {
  const before = head[head.length - 1]
  const after = rest[0]
  if (
    before === undefined ||
    after === undefined ||
    !before.stay.endsAfterWindow ||
    !after.stay.startsBeforeWindow ||
    !samePlace(before.stay, after.stay)
  ) {
    return [...head, ...rest]
  }
  const { startMs, startsBeforeWindow } = before.stay
  const whole: ReadStay = { ...after, stay: { ...after.stay, startMs, startsBeforeWindow } }
  return [...head.slice(0, -1), whole, ...rest.slice(1)]
}

/**
 * The stays of a window, oldest first: those of the device's own trail, and the ones moved here from
 * another record of the same phone. The two come from different trails, so they can overlap in time.
 */
export async function readStays(
  read: ReadCoordinate,
  rows: SavedStayReader,
  deviceId: number,
  window: StayWindow,
): Promise<StayReading> {
  const saved = await rows.overlapping(deviceId, window.sinceMs, window.untilMs)
  const ownRows = saved.filter((row) => row.body.origin === 'own')
  const own = await readOwnStays(read, rows, ownRows, deviceId, window)
  // A stay both records hold is the device's own, as in a merge.
  const starts = new Set(own.stays.map(({ stay }) => stay.startMs))
  const moved = saved
    .filter((row) => row.body.origin === 'moved' && !starts.has(row.startMs))
    .flatMap((row) => clipped(rowStay(row), window))
  if (moved.length === 0) return own
  return {
    ...own,
    stays: [...own.stays, ...moved].sort((a, b) => a.stay.startMs - b.stay.startMs),
  }
}

async function readOwnStays(
  read: ReadCoordinate,
  rows: SavedStayReader,
  saved: readonly SavedStay[],
  deviceId: number,
  window: StayWindow,
): Promise<StayReading> {
  const { sinceMs, untilMs, nowMs } = window
  const [first, last] = await Promise.all([rows.first(deviceId), rows.last(deviceId)])
  if (first === null || last === null || untilMs <= first.startMs) {
    const trail = await readTrail(read, deviceId, sinceMs, untilMs)
    return {
      stays: clusterStays(trail.fixes, trail.held, window).map((stay) => ({ stay, saved: null })),
      lastFix: trail.fixes[trail.fixes.length - 1] ?? trail.held,
      truncated: trail.truncated,
    }
  }
  let truncated = false
  let head: ReadStay[] = []
  if (sinceMs < first.startMs) {
    // One past the end: the fix that opens the first row is what closes the stay before it.
    const trail = await readTrail(read, deviceId, sinceMs, first.startMs + 1)
    truncated = trail.truncated
    head = clusterStays(trail.fixes, trail.held, {
      sinceMs,
      untilMs: first.startMs,
      nowMs,
    }).map((stay) => ({ stay, saved: null }))
  }
  if (untilMs <= last.body.endMs) {
    const stays = joined(head, saved.map(rowStay)).flatMap((stay) => clipped(stay, window))
    return { stays, lastFix: null, truncated }
  }
  const tail = await readTail(read, last, untilMs, nowMs)
  const shown = tail.replacesLast ? saved.filter((row) => row.id !== last.id) : saved
  const end = tail.stays.map(
    (stay): ReadStay => ({
      stay,
      saved: stay.startMs === last.startMs && samePlace(stay, last.body) ? last : null,
    }),
  )
  return {
    stays: joined(head, [...shown.map(rowStay), ...end]).flatMap((stay) => clipped(stay, window)),
    lastFix: tail.lastFix,
    truncated: truncated || tail.truncated,
  }
}
