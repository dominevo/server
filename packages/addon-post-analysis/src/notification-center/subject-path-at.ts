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
  /** Positions up to the frame that were whole-frame placeholders; the subject's box is not one. */
  readonly unlocalized: number
}

export function subjectPathAt(input: SubjectPathAtInput): SubjectPathAt {
  const before = input.trail.filter((p) => p.timestamp <= input.at)
  // A box alone is not a trail: with no position before the frame there is nothing to join it to.
  const end =
    input.subjectBox === null || before.length === 0
      ? []
      : [subjectPathSampleFromBox(input.subjectBox, input.at)]
  const samples = before.map((p) => subjectPathSampleFromBox(p.bbox, p.timestamp))
  const path = buildSubjectPath(
    [...samples, ...end],
    input.maxPoints === undefined ? {} : { maxPoints: input.maxPoints },
  )
  return {
    points: isDrawableSubjectPath(path) ? path.nodes.map((n) => ({ x: n.x, y: n.y })) : [],
    nodes: path.nodes.length,
    unlocalized: buildSubjectPath(samples).unlocalized,
  }
}

export interface SubjectPathFromInput {
  /** The subject's trail, oldest first, normalised to the frame. */
  readonly trail: readonly NcSubjectTrailPoint[]
  /** The instant the frame shows: only later positions are taken. */
  readonly at: number
  /** The last instant taken. */
  readonly until: number
  /** Where the path up to the frame ended; `null` when there is none. */
  readonly start: SubjectPathPoint | null
  /** The subject's box on the frame, whose centre is the start when there is no path. */
  readonly subjectBox: NcNormBox | null
  readonly maxPoints: number
}

/**
 * Where the subject went AFTER the frame, reduced as the path before it and joined to it: the first
 * point is `start`, else the centre of the subject's box. Empty when it has neither (nothing to join
 * the line to), or when fewer than two points are left.
 */
export function subjectPathFrom(input: SubjectPathFromInput): readonly SubjectPathPoint[] {
  const start =
    input.start ??
    (input.subjectBox === null
      ? undefined
      : buildSubjectPath([subjectPathSampleFromBox(input.subjectBox)]).nodes[0])
  if (start === undefined) return []
  const path = buildSubjectPath(
    [
      { x: start.x, y: start.y, timestamp: input.at },
      ...input.trail
        .filter((p) => p.timestamp > input.at && p.timestamp <= input.until)
        .map((p) => subjectPathSampleFromBox(p.bbox, p.timestamp)),
    ],
    { maxPoints: input.maxPoints },
  )
  return isDrawableSubjectPath(path) ? path.nodes.map((n) => ({ x: n.x, y: n.y })) : []
}
