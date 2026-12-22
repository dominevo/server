/**
 * The features of one track, as `track_review_frame` shows them next to its picture. Ranking
 * suspects is the hub's (`pipelineAnalytics.getTrackReviewTriage`, tool `track_review_triage`).
 */
import type { TriageFeatures } from '@dominevo/types'
import type { TriageTrack } from './hub-api.js'

const MOVED_DISTANCE = 0.05

export function extractFeatures(track: TriageTrack): TriageFeatures {
  const env = track.envelope
  const area = env ? Math.max(0, env.maxX - env.minX) * Math.max(0, env.maxY - env.minY) : null
  const samples = track.positions?.length ?? 0
  return {
    trackId: track.trackId,
    deviceId: track.deviceId,
    className: track.className,
    label: track.label ?? null,
    labelScore: track.labelScore ?? null,
    durationMs: Math.max(0, track.lastSeen - track.firstSeen),
    // Slim rows carry no positions: unknown is `null`, never 0.
    observations: samples > 0 ? samples : null,
    moved: track.totalDistance >= MOVED_DISTANCE,
    envelopeArea: area,
    classes: [...(track.classes ?? [track.className])],
    hasFace: track.hasFace === true,
    hasRider: track.hasRider === true,
    firstSeen: track.firstSeen,
  }
}
