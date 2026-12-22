/**
 * `getTimelineAudit`: the Timeline's events for chosen cameras over N days — does each event have
 * its images, and is its time span on a recording?
 *
 * Read-only and bounded. Events are the camera's tracks paged with the cursor of
 * `listRecentTracks` up to `maxEventsPerCamera`; the media index (no bytes) is read for an even
 * sample of at most `mediaSamplePerCamera` closed tracks, four at a time; recording coverage is
 * ONE availability read per camera. Nothing is reported absent when it could not be read.
 */
import type {
  RecordingAvailability,
  RecordingSource,
  TimelineAuditInput,
  TimelineAuditResult,
  TimelineCameraSummary,
  TimelineFailingEvent,
  TimelineMediaKind,
  Track,
} from '@dominevo/types'
import {
  RECORDING_SOURCE_DOMINEVO,
  RECORDING_SOURCE_DOMINEVO_ADDON,
  TIMELINE_MEDIA_KINDS,
} from '@dominevo/types'
import { attempt, pct } from '../read.js'
import {
  gapsWithEvents,
  type Interval,
  judgeCoverage,
  type MediaReading,
  mediaProblem,
  mergeIntervals,
} from './coverage.js'

const DAY_MS = 86_400_000
const PAGE = 200
/** At most this many media index reads in flight; result order follows the input. */
const MEDIA_READ_CONCURRENCY = 4

/** What the audit reads of a track: the slim projection carries all of it. */
export type TimelineTrack = Pick<
  Track,
  'trackId' | 'deviceId' | 'className' | 'source' | 'firstSeen' | 'lastSeen' | 'active'
>

/** What the audit reads of a media index row. */
export interface TimelineMediaRow {
  readonly kind: string
  readonly sizeBytes: number
}

/** What the audit reads of a recording source row. */
export type TimelineSourceRow = Pick<RecordingSource, 'source' | 'addonId'>

export interface TimelineTrackPage {
  readonly tracks: readonly TimelineTrack[]
  readonly nextCursor: string | null
}

export interface TimelineAuditPorts {
  readonly listRecentTracks: (input: {
    deviceIds: number[]
    since: number
    until: number
    limit: number
    projection: 'slim'
    cursor?: string
  }) => Promise<TimelineTrackPage>
  readonly listTrackMedia: (input: {
    trackId: string
    deviceId: number
  }) => Promise<readonly TimelineMediaRow[]>
  readonly listSources: (deviceId: number) => Promise<readonly TimelineSourceRow[]>
  readonly getAvailability: (input: {
    deviceId: number
    provider: string
    fromMs: number
    toMs: number
  }) => Promise<RecordingAvailability>
}

/** A track the Timeline does not draw as an event: derived from a sensor or a switch, or audio. */
function isNotAnEvent(t: TimelineTrack): boolean {
  return (
    t.trackId.startsWith('pa-synth-') ||
    t.source === 'sensor' ||
    t.source === 'audio' ||
    t.className === 'switch'
  )
}

async function listEvents(
  ports: TimelineAuditPorts,
  deviceId: number,
  window: Interval,
  cap: number,
): Promise<{ tracks: TimelineTrack[]; truncated: boolean }> {
  const tracks: TimelineTrack[] = []
  let cursor: string | undefined
  while (tracks.length < cap) {
    const page = await ports.listRecentTracks({
      deviceIds: [deviceId],
      since: window.start,
      until: window.end,
      limit: Math.min(PAGE, cap - tracks.length),
      projection: 'slim',
      ...(cursor !== undefined ? { cursor } : {}),
    })
    tracks.push(...page.tracks)
    cursor = page.nextCursor ?? undefined
    if (cursor === undefined || page.tracks.length === 0) return { tracks, truncated: false }
  }
  return { tracks, truncated: cursor !== undefined }
}

async function readMedia(ports: TimelineAuditPorts, track: TimelineTrack): Promise<MediaReading> {
  const read = await attempt(() =>
    ports.listTrackMedia({ trackId: track.trackId, deviceId: track.deviceId }),
  )
  if (!read.ok) return { kinds: null, empty: new Set() }
  return {
    kinds: new Set(read.value.map((r) => r.kind)),
    empty: new Set(read.value.filter((r) => r.sizeBytes <= 0).map((r) => r.kind)),
  }
}

async function readInBatches(
  ports: TimelineAuditPorts,
  tracks: readonly TimelineTrack[],
): Promise<MediaReading[]> {
  const out: MediaReading[] = []
  for (let i = 0; i < tracks.length; i += MEDIA_READ_CONCURRENCY) {
    const batch = tracks.slice(i, i + MEDIA_READ_CONCURRENCY)
    out.push(...(await Promise.all(batch.map((t) => readMedia(ports, t)))))
  }
  return out
}

type RecordingRead =
  | { readonly ok: true; readonly ranges: Interval[]; readonly note: string | null }
  | { readonly ok: false; readonly reason: string }

async function readRecording(
  ports: TimelineAuditPorts,
  deviceId: number,
  window: Interval,
): Promise<RecordingRead> {
  const read = await attempt(async () => {
    const sources = await ports.listSources(deviceId)
    const ours = sources.find(
      (s) =>
        s.source === RECORDING_SOURCE_DOMINEVO || s.addonId === RECORDING_SOURCE_DOMINEVO_ADDON,
    )
    if (ours === undefined) return null
    return ports.getAvailability({
      deviceId,
      provider: ours.addonId ?? RECORDING_SOURCE_DOMINEVO_ADDON,
      fromMs: window.start,
      toMs: window.end,
    })
  })
  if (!read.ok) return { ok: false, reason: read.reason }
  if (read.value === null)
    return { ok: false, reason: 'the camera has no Dominevo recording source' }
  const answer = read.value
  if (answer.read === 'unreadable')
    return { ok: false, reason: 'the recorder answered unreadable — coverage unknown' }
  const profiles = new Set(answer.ranges.map((r) => r.profile))
  return {
    ok: true,
    ranges: mergeIntervals(answer.ranges.map((r) => ({ start: r.startMs, end: r.endMs }))),
    note:
      profiles.size > 1 ? `ranges of several profiles merged (${[...profiles].join(', ')})` : null,
  }
}

interface CameraAudit {
  readonly summary: TimelineCameraSummary
  readonly failing: TimelineFailingEvent[]
}

interface CameraOptions {
  readonly cap: number
  readonly sample: number
  readonly required: readonly TimelineMediaKind[]
  readonly minGapMs: number
}

async function auditCamera(
  ports: TimelineAuditPorts,
  deviceId: number,
  window: Interval,
  opts: CameraOptions,
): Promise<CameraAudit> {
  const listedRead = await attempt(() => listEvents(ports, deviceId, window, opts.cap))
  if (!listedRead.ok) {
    return {
      summary: {
        deviceId,
        error: listedRead.reason,
        events: null,
        open: null,
        eventsTruncated: null,
        media: null,
        recording: null,
        failingEvents: 0,
      },
      failing: [],
    }
  }
  const listed = listedRead.value
  const events = listed.tracks.filter((t) => !isNotAnEvent(t))
  const closed = events.filter((t) => t.active !== true)
  const stride = Math.max(1, Math.ceil(closed.length / opts.sample))
  const sampled = closed.filter((_, i) => i % stride === 0).slice(0, opts.sample)
  const failing = new Map<string, TimelineFailingEvent>()
  const failingOf = (t: TimelineTrack): TimelineFailingEvent => {
    const existing = failing.get(t.trackId)
    if (existing !== undefined) return existing
    const created: TimelineFailingEvent = {
      deviceId: t.deviceId,
      trackId: t.trackId.slice(0, 8),
      fullTrackId: t.trackId,
      className: t.className,
      firstSeen: t.firstSeen,
      lastSeen: t.lastSeen,
      problems: [],
    }
    failing.set(t.trackId, created)
    return created
  }

  const kindCount: Record<string, number> = Object.fromEntries(
    TIMELINE_MEDIA_KINDS.map((k) => [k, 0]),
  )
  let complete = 0
  let unreadable = 0
  const readings = await readInBatches(ports, sampled)
  for (const [index, track] of sampled.entries()) {
    const reading = readings[index] ?? { kinds: null, empty: new Set<string>() }
    for (const k of TIMELINE_MEDIA_KINDS) {
      if (reading.kinds?.has(k) && !reading.empty.has(k)) kindCount[k] = (kindCount[k] ?? 0) + 1
    }
    const problem = mediaProblem(reading, opts.required)
    if (problem === null) complete += 1
    else {
      if (problem.kind === 'media-unreadable') unreadable += 1
      failingOf(track).problems.push(problem)
    }
  }

  const recording = await readRecording(ports, deviceId, window)
  let recordingSummary: TimelineCameraSummary['recording']
  if (!recording.ok) {
    recordingSummary = { read: false, reason: recording.reason }
  } else {
    const spans = events.map((t) => ({ start: t.firstSeen, end: t.lastSeen }))
    let covered = 0
    const reasons: Record<string, number> = {}
    events.forEach((t, i) => {
      const span = spans[i]
      if (span === undefined) return
      const verdict = judgeCoverage(span, recording.ranges)
      if (verdict.covered) {
        covered += 1
        return
      }
      reasons[verdict.reason] = (reasons[verdict.reason] ?? 0) + 1
      failingOf(t).problems.push({
        kind: 'recording',
        reason: verdict.reason,
        coveredFraction: verdict.coveredFraction,
      })
    })
    recordingSummary = {
      read: true,
      eventsCovered: covered,
      eventsUncovered: events.length - covered,
      coveredPct: pct(covered, events.length),
      uncoveredReasons: reasons,
      gapsWithEvents: gapsWithEvents(recording.ranges, spans, opts.minGapMs),
      ...(recording.note !== null ? { note: recording.note } : {}),
    }
  }

  const readable = sampled.length - unreadable
  return {
    summary: {
      deviceId,
      error: null,
      events: events.length,
      open: events.length - closed.length,
      eventsTruncated: listed.truncated,
      media: {
        checked: sampled.length,
        sampled: sampled.length < closed.length,
        unreadable,
        completePct: pct(complete, readable),
        presentPct: Object.fromEntries(
          TIMELINE_MEDIA_KINDS.map((k) => [k, pct(kindCount[k] ?? 0, readable)]),
        ),
      },
      recording: recordingSummary,
      failingEvents: failing.size,
    },
    failing: [...failing.values()],
  }
}

export async function timelineAudit(
  ports: TimelineAuditPorts,
  input: TimelineAuditInput,
  now: number,
): Promise<TimelineAuditResult> {
  const days = input.days ?? 1
  const window: Interval = { start: now - days * DAY_MS, end: now }
  const required = input.requiredKinds ?? ['thumbnail', 'firstFrame', 'lastFrame']
  const cameras: TimelineCameraSummary[] = []
  const failing: TimelineFailingEvent[] = []
  for (const deviceId of input.deviceIds) {
    const audit = await auditCamera(ports, deviceId, window, {
      cap: input.maxEventsPerCamera ?? 300,
      sample: input.mediaSamplePerCamera ?? 100,
      required,
      minGapMs: (input.minGapSec ?? 60) * 1000,
    })
    cameras.push(audit.summary)
    failing.push(...audit.failing)
  }
  const ordered = failing.toSorted((a, b) => b.firstSeen - a.firstSeen)
  const offset = input.offset ?? 0
  const limit = input.limit ?? 50
  const page = ordered.slice(offset, offset + limit)
  return {
    window: { days, since: window.start, until: window.end },
    requiredKinds: [...required],
    note: 'Media presence comes from the media index (kind present and non-empty); bytes are not fetched. Media is sampled per camera; recording coverage covers every listed event.',
    cameras,
    failing: {
      total: ordered.length,
      offset,
      returned: page.length,
      nextOffset: offset + page.length < ordered.length ? offset + page.length : null,
      events: page,
    },
  }
}
