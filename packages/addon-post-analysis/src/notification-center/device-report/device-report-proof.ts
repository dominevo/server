/**
 * What proves that a part of the system which said nothing for hours is at rest, and not dead
 * (planning#1629): its own reading now, taken once while the report is built.
 *
 * The recorder writes a power only when it moves by 50 W and a counter only when it moves. When the
 * part answers now with the value it had at its last row, and its counters stand where they stood,
 * the row held all along, unless a counter grew after it by more than rest explains. That another part is read, or that a counter wrote nothing, proves
 * nothing.
 */
import type { EnergySystemStatus } from '@dominevo/types'
import type { CounterRead, PartReads, PowerProof, ReadWindow } from './device-report-coverage.js'
import { movesPastRest } from './device-report-rest.js'

const MINUTE_MS = 60_000
/** A reading older than this says nothing about now. */
const FRESH_MS = 10 * MINUTE_MS
/** A report built later than this after its window tells about another moment. */
const SOON_MS = 30 * MINUTE_MS
/** A gauge that wrote a row this shortly before the end of the window is alive. */
const ALIVE_MS = 60 * MINUTE_MS
/** The recorder's deadband: a smaller move is not written. */
const DEADBAND_W = 50
/** Counters are decimals that went through a store and a wire. */
const SAME_KWH = 1e-6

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

/** The part as the system reports it now: its watts, and its counters by series key. */
interface LivePart {
  readonly powerW: number | null
  readonly counters: Readonly<Record<string, number | null>>
}

function livePart(name: PartName, live: EnergySystemStatus): LivePart | null {
  const { solar, grid, house, heatPump, storage } = live
  switch (name) {
    case 'solar':
      return solar && { powerW: solar.powerW, counters: { 'solar.energyKwh': solar.energyKwh } }
    case 'house':
      return house && { powerW: house.powerW, counters: { 'house.energyKwh': house.energyKwh } }
    case 'heatPump':
      return (
        heatPump && {
          powerW: heatPump.powerW,
          counters: { 'heatPump.energyKwh': heatPump.energyKwh },
        }
      )
    case 'grid':
      return (
        grid && {
          powerW: grid.powerW,
          counters: { 'grid.importKwh': grid.importKwh, 'grid.exportKwh': grid.exportKwh },
        }
      )
    case 'storage':
      return (
        storage && {
          powerW: storage.powerW,
          counters: {
            'storage.chargedKwh': storage.chargedKwh,
            'storage.dischargedKwh': storage.dischargedKwh,
          },
        }
      )
  }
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
  const now = live === null ? null : livePart(name, live)
  if (now === null || now.powerW === null || power.kind !== 'read') return NOTHING
  const row = power.points.findLast((point) => point.last !== null)
  const last = row === undefined || row.last === null ? power.held : { value: row.last, t: row.t }
  if (last === null) return NOTHING
  const isStill = ({ key, kind, last: written }: CounterRead): boolean => {
    const value = now.counters[key] ?? null
    return (
      kind === 'read' &&
      written !== null &&
      value !== null &&
      Math.abs(value - written.value) < SAME_KWH
    )
  }
  // A load that draws moves its counter: a power that is not at rest beside one that stood is dead.
  const agrees = Math.abs(last.value) < DEADBAND_W || counters.length === 0
  const hasWorked = [...movesPastRest({ power, counters }, window)].some((t) => t > last.t)
  const isHeld =
    agrees &&
    !hasWorked &&
    Math.abs(now.powerW - last.value) < DEADBAND_W &&
    counters.every(isStill) &&
    !(await hasRowAfter())
  const isAlive = isHeld || last.t >= window.toMs - ALIVE_MS
  return {
    sinceMs: isHeld ? last.t : null,
    still: new Map(
      isAlive
        ? counters.flatMap((own): [string, number][] =>
            isStill(own) && own.last !== null ? [[own.key, own.last.t]] : [],
          )
        : [],
    ),
  }
}
