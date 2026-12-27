import { z } from 'zod'

/**
 * How a delivered parcel was first seen (planning#1650).
 *
 * `by` says what drew the box: the object detector, or the comparison of the
 * scene before and after (D931). `score` is always the DETECTOR's, 0..1: on a
 * scene comparison it is there only when the detector also had a box at that
 * place. Absent means nothing scored the parcel: unknown, never 0 and never 1.
 * `at` is the instant of the look that concluded it; the event itself is dated
 * later when a model check ran in between. `nodeId` is the node that held the
 * camera's newest look when the parcel was delivered, absent when unknown.
 */
export const PackageSeenSchema = z.object({
  by: z.enum(['detector', 'scene-difference']),
  at: z.number(),
  score: z.number().min(0).max(1).optional(),
  nodeId: z.string().min(1).optional(),
})
export type PackageSeen = z.infer<typeof PackageSeenSchema>
