/**
 * `getTrackReviewTriage`: rank recent tracks by how likely their class is wrong.
 *
 * Reads this addon's tracks and retrain corpus (ports) and the camera list. A failed track read
 * fails the call (a ranking over nothing would read as "no suspects"); a failed corpus read does
 * NOT: it is named in `training`, nothing is marked or skipped, and `inTraining: null` then means
 * unknown. A window the walk did not finish says so in `warning` and `fetched`.
 */
import type { TrackReviewTriageInput, TrackReviewTriageResult } from '@dominevo/types'
import { TRACK_REVIEW_MAX_CONTROL, TRACK_REVIEW_MAX_SUSPECTS } from '@dominevo/types'
import { attempt } from '../read.js'
import {
  type CollectedTracks,
  type CollectPorts,
  windowHours,
  collectTracks,
  MAX_TRACKS,
  MAX_WALK_MS,
} from './collect.js'
import { loadTrainingMembership, type TrainingPorts } from './training.js'
import { DEFAULT_TRIAGE_OPTIONS, type TriageOptions, triageTracks } from './triage.js'

export type TrackReviewTriagePorts = CollectPorts & TrainingPorts

export interface TrackReviewTriageClock {
  readonly now: () => number
  readonly random: () => number
}

function clampInt(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return fallback
  return Math.min(Math.floor(value), max)
}

/** First thing the reader sees when the window was not walked whole. */
function truncationNotice(c: CollectedTracks, hours: number): string | null {
  if (!c.truncated) return null
  const why =
    c.truncatedBy === 'max-wall-time'
      ? `the ${MAX_WALK_MS / 1000} s walk time ran out`
      : `the ${MAX_TRACKS} track bound was reached`
  return `WARNING: PARTIAL RESULT. The ${hours} h window was NOT fully read: ${why} after ${c.tracks.length} tracks / ${c.pages} pages (${c.camerasComplete} of ${c.cameras} cameras complete). Cameras were read newest-first in turn, so the unread part is the OLDEST tracks. The ranking below covers only what was read; narrow hours or deviceIds to cover the rest.`
}

export async function trackReviewTriage(
  ports: TrackReviewTriagePorts,
  input: TrackReviewTriageInput,
  clock: TrackReviewTriageClock,
): Promise<TrackReviewTriageResult> {
  const options: TriageOptions = {
    ...DEFAULT_TRIAGE_OPTIONS,
    ...(input.suspectLabels !== undefined
      ? { suspectLabels: input.suspectLabels.map((l) => l.toLowerCase()) }
      : {}),
    ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
  }
  const hours = windowHours(input.hours)
  const collected = await collectTracks(ports, {
    hours,
    now: clock.now(),
    ...(input.deviceIds !== undefined ? { deviceIds: input.deviceIds } : {}),
    ...(input.classes !== undefined ? { classes: input.classes } : {}),
  })
  const excludeInTraining = input.excludeInTraining !== false
  const trainingRead = await attempt(() => loadTrainingMembership(ports))
  const training = trainingRead.ok ? trainingRead.value : undefined
  const ranking = triageTracks(
    collected.tracks,
    options,
    {
      maxSuspects: clampInt(input.maxSuspects, 40, TRACK_REVIEW_MAX_SUSPECTS),
      controlSize: clampInt(input.controlSize, 15, TRACK_REVIEW_MAX_CONTROL),
    },
    clock.random,
    {
      cameraNames: collected.cameraNames,
      excludeInTraining,
      ...(training !== undefined ? { training } : {}),
    },
  )
  return {
    window: { hours, cameras: collected.cameras },
    fetched: {
      tracks: collected.tracks.length,
      pages: collected.pages,
      truncated: collected.truncated,
      ...(collected.truncatedBy !== undefined ? { truncatedBy: collected.truncatedBy } : {}),
      camerasComplete: collected.camerasComplete,
    },
    skippedDeviceIds: [...collected.skippedDeviceIds],
    warning: truncationNotice(collected, hours),
    ...ranking,
    training: trainingRead.ok
      ? { read: true, framesRead: trainingRead.value.framesRead, unreadable: null }
      : { read: false, framesRead: null, unreadable: trainingRead.reason },
  }
}
