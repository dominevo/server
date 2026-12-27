import { z } from 'zod'

/**
 * How a track was produced. `pipeline` (default / absent) = the spatial
 * detection+tracking pipeline. Every OTHER value is a SYNTHETIC projection —
 * no positions, a single snapshot, and no bbox trajectory at all:
 *
 *  - `sensor` — a linked sensor/control device state change.
 *  - `audio` — an audio event on the camera itself that was anomalous for
 *    THAT camera, loud, and heard while nothing visual was happening (D62).
 *
 *  - `onboard` — the CAMERA's own firmware, paired with a decoded frame in
 *    that frame's pixel space. A real root detector and a SPATIAL one: its
 *    boxes are the same kind of fact `pipeline`'s are, produced by a different
 *    detector.
 *
 * `onboard` was missing here while `DetectionSourceSchema` already had it, so
 * a persisted onboard track failed `safeParse` on read and came back with NO
 * source at all — which `isSpatialTrack` then admitted by accident, through the
 * `undefined` arm rather than by anybody's decision, and which `excludeSources`
 * could not name.
 *
 * The spatial subsystems (tracker association, occupancy count, re-id /
 * embedding, resurrection) MUST skip every synthetic source. Test for that
 * with `isSpatialTrack`, which allow-lists the spatial sources explicitly — a
 * `!== 'sensor'` check silently readmits every source added after it was
 * written.
 */
export const TrackSourceSchema = z.enum(['pipeline', 'onboard', 'sensor', 'audio'])
export type TrackSource = z.infer<typeof TrackSourceSchema>
