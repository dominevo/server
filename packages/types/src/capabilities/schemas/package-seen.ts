import { z } from 'zod'

/**
 * How a delivered parcel was first seen (planning#1650).
 *
 * `by` says what drew the box: the object detector, or the comparison of the
 * scene before and after (D931), which has no class score of its own. `score`
 * is the detector's, 0..1, and is absent when nothing scored the parcel: an
 * absent score is unknown, never 0 and never 1. `nodeId` is the node that held
 * the frame it was seen in, which is where detection ran on it (frames never
 * leave their node), absent when unknown.
 */
export const PackageSeenSchema = z.object({
  by: z.enum(['detector', 'scene-difference']),
  score: z.number().min(0).max(1).optional(),
  nodeId: z.string().min(1).optional(),
})
export type PackageSeen = z.infer<typeof PackageSeenSchema>
