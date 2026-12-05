/**
 * witnessed-movement — which of this frame's detections belong to a track that
 * has visibly MOVED (planning#923).
 *
 * The stationary gate runs before the tracker, so a detection has no track yet.
 * The evidence the gate can use is the tracker's own live tracklets from the
 * frames before: a detection that continues one (same class, overlapping its
 * last box) and sits well away from where that tracklet was BORN is a subject
 * that is going somewhere. A still subject whose detection jitters never gets
 * that far from its birth box, so jitter is not movement.
 *
 * This is positive evidence only: it arms a parked car's departure strike, it
 * never retires anything by itself, and nothing about an UNDETECTED parked car
 * (the night case) can produce it.
 */
import { centroid, iou, normaliseStationaryClass } from './stationary-match.js'
import type { StationaryBbox } from './stationary-types.js'

/** A tracklet's net centre displacement, as a fraction of its box width, past
 *  which the subject counts as moving. A 1100 px car must travel ~165 px. */
export const WITNESSED_MOVE_MIN_FRAC = 0.15
/** IoU with the tracklet's last box for a detection to CONTINUE it. */
export const WITNESSED_CONTINUE_MIN_IOU = 0.3

/** What the tracker lends the gate about one live tracklet. */
export interface MovementWitness {
  readonly klass: string
  readonly firstBox: StationaryBbox
  readonly lastBox: StationaryBbox
}

export interface WitnessedDetection {
  readonly bbox: StationaryBbox
  readonly class: string
}

export function movingDetectionIndices(
  detections: readonly WitnessedDetection[],
  witnesses: readonly MovementWitness[],
): ReadonlySet<number> {
  const moving = new Set<number>()
  if (witnesses.length === 0) return moving
  for (let di = 0; di < detections.length; di++) {
    const det = detections[di]!
    const cls = normaliseStationaryClass(det.class)
    for (const w of witnesses) {
      if (normaliseStationaryClass(w.klass) !== cls) continue
      if (iou(w.lastBox, det.bbox) < WITNESSED_CONTINUE_MIN_IOU) continue
      const from = centroid(w.firstBox)
      const to = centroid(det.bbox)
      const travelled = Math.hypot(to.x - from.x, to.y - from.y)
      if (travelled >= WITNESSED_MOVE_MIN_FRAC * Math.max(det.bbox.w, 1)) {
        moving.add(di)
        break
      }
    }
  }
  return moving
}
