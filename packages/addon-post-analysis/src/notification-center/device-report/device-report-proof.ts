/**
 * What proves that a part of the system which said nothing for hours is at rest, and not dead
 * (planning#1629): its own reading now, taken once while the report is built.
 *
 * The recorder writes a power only when it moves by 50 W and a counter only when it moves. When the
 * part answers now with the value it had at its last row, and its counters stand where they stood,
 * the row held all along, unless a counter grew after it by more than rest explains. That another part is read, or that a counter wrote nothing, proves
 * nothing.
 */
import {
  energyReadingsNow,
  type EnergySystemStatus,
  isSameKwh,
  stillCounters,
} from '@dominevo/types'
import type { CounterRead, PartReads, PowerProof, ReadWindow } from './device-report-coverage.js'
import { movesPastRest } from './device-report-rest.js'

const MINUTE_MS = 60_000
/** A reading older than this says nothing about now. */
const FRESH_MS = 10 * MINUTE_MS
/** A report built later than this after its window tells about another moment. */
const SOON_MS = 30 * MINUTE_MS
/** The recorder's deadband: a smaller move is not written. */
const DEADBAND_W = 50

export type PartName = 'solar' | 'grid' | 'house' | 'heatPump' | 'storage'

export const PART_NAMES: readonly PartName[] = ['solar', 'grid', 'house', 'heatPump', 'storage']

/** What the report may know beside the history. */
export interface ReportEvidence {
  readonly nowMs: number
  /** The system as it answers now; null = it could not be read. */
  readonly live: EnergySystemStatus | null
  readonly isDark?: (t: number) => boolean
  /** What the window that follows this one knows: the one before is read with it. */
  readonly after?: WindowProofs
}

/** What one window proves about the hours before it. */
export interface WindowProofs {
  readonly power: Readonly<Record<PartName, PowerProof>>
  /** Counter key → when its last value was written, when it still stands there now. */
  readonly still: ReadonlyMap<string, number>
}

/** The reading, when it tells about the end of the window. */
export function usableLive(
  { live, nowMs }: ReportEvidence,
  { toMs, bucketMs }: ReadWindow,
): EnergySystemStatus | null {
  if (live === null) return null
  const isFresh = Math.abs(nowMs - live.lastFetchedAt) <= FRESH_MS
  // The window is cut to whole buckets, so it may end up to one bucket before the schedule does.
  const isSoon = nowMs >= toMs && nowMs - toMs <= SOON_MS + bucketMs
  return isFresh && isSoon ? live : null
}

export interface PartProof {
  readonly sinceMs: number | null
  readonly still: ReadonlyMap<string, number>
}

const NOTHING: PartProof = { sinceMs: null, still: new Map() }

/** `hasRowAfter`: whether the power wrote a row between the window and now. */
export async function provePart(
  name: PartName,
  { power, counters }: Pick<PartReads, 'power' | 'counters'>,
  live: EnergySystemStatus | null,
  window: ReadWindow,
  hasRowAfter: () => Promise<boolean>,
): Promise<PartProof> {
  if (live === null) return NOTHING
  const now = energyReadingsNow(live)
  const powerNowW = now[`${name}.powerW`] ?? null
  const row = power.kind === 'read' ? power.points.findLast((point) => point.last !== null) : null
  const held = power.kind === 'read' ? power.held : null
  const last =
    row === null || row === undefined || row.last === null ? held : { value: row.last, t: row.t }
  const still = stillCounters(
    {
      powerLast: last,
      powerNowW,
      counters: counters.map((own) => ({
        key: own.key,
        last: own.kind === 'read' ? own.last : null,
        lastMoveMs: own.moves.at(-1)?.t ?? null,
        now: now[own.key] ?? null,
      })),
    },
    window.toMs,
  )
  if (last === null || powerNowW === null) return { sinceMs: null, still }
  const isStill = ({ key, kind, last: written }: CounterRead): boolean => {
    const value = now[key] ?? null
    return kind === 'read' && written !== null && value !== null && isSameKwh(value, written.value)
  }
  // A load that draws moves its counter: a power that is not at rest beside one that stood is dead.
  const agrees = Math.abs(last.value) < DEADBAND_W || counters.length === 0
  const hasWorked = [...movesPastRest({ power, counters }, window)].some((t) => t > last.t)
  const isHeld =
    agrees &&
    !hasWorked &&
    Math.abs(powerNowW - last.value) < DEADBAND_W &&
    counters.every(isStill) &&
    !(await hasRowAfter())
  return { sinceMs: isHeld ? last.t : null, still }
}
