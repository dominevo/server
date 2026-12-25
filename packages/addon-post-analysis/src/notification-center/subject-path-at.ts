/**
 * The subject's path as a debug tool draws it on a frame (planning#1499): the subject's own trail
 * up to the frame's instant, ending at the subject's box when it has one there. The review set of
 * an app and the debug still of every other notifier read it here, so both show the same line.
 */
import {
  buildSubjectPath,
  isDrawableSubjectPath,
  type SubjectPathPoint,
  subjectPathSampleFromBox,
} from '@dominevo/types'
import type { NcNormBox } from './notification-image.js'
import type { NcSubjectTrailPoint } from './trigger-zone-still.js'

export interface SubjectPathAtInput {
  /** The subject's trail, oldest first, normalised to the frame. */
  readonly trail: readonly NcSubjectTrailPoint[]
  /** The instant the frame shows. */
  readonly at: number
  /** The subject's box on that frame; null when it had none. */
  readonly subjectBox: NcNormBox | null
  readonly maxPoints?: number
}

export interface SubjectPathAt {
  /** Oldest first; empty when there are fewer than two points. */
  readonly points: readonly SubjectPathPoint[]
  /** What the trail reduced to, for the line that says why nothing is drawn. */
  readonly nodes: number
  readonly unlocalized: number
}

export function subjectPathAt(input: SubjectPathAtInput): SubjectPathAt {
  const before = input.trail.filter((p) => p.timestamp <= input.at)
  // A box alone is not a trail: with no position before the frame there is nothing to join it to.
  const end =
    input.subjectBox === null || before.length === 0
      ? []
      : [subjectPathSampleFromBox(input.subjectBox, input.at)]
  const path = buildSubjectPath(
    [...before.map((p) => subjectPathSampleFromBox(p.bbox, p.timestamp)), ...end],
    input.maxPoints === undefined ? {} : { maxPoints: input.maxPoints },
  )
  return {
    points: isDrawableSubjectPath(path) ? path.nodes.map((n) => ({ x: n.x, y: n.y })) : [],
    nodes: path.nodes.length,
    unlocalized: path.unlocalized,
  }
}
