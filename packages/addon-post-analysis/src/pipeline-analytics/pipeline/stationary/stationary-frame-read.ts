/**
 * stationary-frame-read — what the detector said on ONE frame, kept so a
 * reader that is not the registry can tell an absence from a blind read
 * (planning#923).
 *
 * The registry already scans every frame against its entries. This is the same
 * scan, remembered: the boxes the detector returned per class (at or above the
 * operator's floor — the gate is handed nothing else) and, per known entry, how
 * many same-class boxes there were. A read where a known parked entry saw no
 * same-class box at all (`no-same-class-detection`) is a read from a detector
 * that could not see the scene, and says nothing about any other spot.
 */
import { normaliseStationaryClass, type StationaryDetectionLike } from './stationary-match.js'
import type { StationaryBbox, StationaryEntry } from './stationary-types.js'

export interface StationaryFrameReadEntry {
  readonly entryId: string
  readonly className: string
  /** Same-class boxes this frame, anywhere — 0 is `no-same-class-detection`. */
  readonly sameClassDetections: number
}

export interface StationaryFrameRead {
  /** The observed-frame time the read was taken at. */
  readonly timestamp: number
  /** The boxes of each normalised class this frame. */
  readonly boxesByClass: ReadonlyMap<string, readonly StationaryBbox[]>
  readonly entries: readonly StationaryFrameReadEntry[]
}

export function buildStationaryFrameRead(
  timestamp: number,
  entries: readonly StationaryEntry[],
  detections: readonly StationaryDetectionLike[],
): StationaryFrameRead {
  const boxesByClass = new Map<string, StationaryBbox[]>()
  for (const d of detections) {
    const cls = normaliseStationaryClass(d.className)
    const list = boxesByClass.get(cls)
    if (list === undefined) boxesByClass.set(cls, [d.bbox])
    else list.push(d.bbox)
  }
  return {
    timestamp,
    boxesByClass,
    entries: entries.map((e) => ({
      entryId: e.id,
      className: e.className,
      sameClassDetections: boxesByClass.get(normaliseStationaryClass(e.className))?.length ?? 0,
    })),
  }
}

/**
 * Why a read cannot be used as proof that something is ABSENT, or `undefined`
 * when it can. BLIND = a known entry of the held class came back
 * `no-same-class-detection`, or the class had no box at all while parked
 * entries exist on the camera (D49: a read that would destroy state is never
 * one of those).
 */
export function blindReadReason(read: StationaryFrameRead, className: string): string | undefined {
  const cls = normaliseStationaryClass(className)
  const blindEntry = read.entries.find(
    (e) => normaliseStationaryClass(e.className) === cls && e.sameClassDetections === 0,
  )
  if (blindEntry !== undefined) return `known entry ${blindEntry.entryId} no-same-class-detection`
  const sameClass = read.boxesByClass.get(cls)?.length ?? 0
  if (sameClass === 0 && read.entries.length > 0) {
    return 'no same-class detection while parked entries exist'
  }
  return undefined
}
