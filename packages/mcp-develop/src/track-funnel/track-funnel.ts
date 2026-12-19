/**
 * `track_funnel`: why do events not become tracks, per camera?
 *
 * Joins what the hub already keeps, read-only and bounded, through its public
 * tRPC API: motion episodes and object events (exact totals from
 * `getEventDensity`), the birth-decision ledger (`listBirthDecisions`), the
 * camera's tracks (parked ones too) with their media index, a delivered
 * notification (`notificationRules.getHistory`), and the server log lines
 * around the events (`logs.query`).
 *
 * What the hub does NOT store is said so: a refusal BEFORE a birth candidate
 * exists is a log line, never a record, and the report marks those steps as not
 * recorded instead of reading silence as "never happened". A read that failed
 * is a reason, never a zero. The tool reports; it proposes no change.
 */
import { MediaInfoSchema, type Track } from '@dominevo/develop'
import { z } from 'zod'
import { type LogExcerpt, pickLogSource, readLogExcerpt } from '../analysis/logs.js'
import { attempt, DAY_MS, pct, type Read, readParsed, resolveCamera } from '../analysis/read.js'
import type { ReadHub } from '../analysis/read-hub.js'
import {
  defaultTimeZone,
  formatLocalTime,
  isTimeZone,
  parseLocalTime,
  timeZoneNote,
} from '../analysis/time.js'
import {
  buildClassFunnels,
  clusterHints,
  DecisionRowsSchema,
  DensitySchema,
  isPassage,
  listTracks,
  MotionRowsSchema,
  matchEpisodes,
  nearestDecision,
  ObjectRowsSchema,
  rankGateReasons,
  StatusSchema,
} from './core.js'
import { drillDown } from './drilldown.js'
import { buildFunnelReport } from './report.js'
import { describeSettings, macroClassOf, preGateCauses, readCameraSettings } from './settings.js'

const LEDGER_CAP_ROWS = 30_000
const LEDGER_READ_LIMIT = 5000
const MEDIA_KINDS = ['thumbnail', 'firstFrame', 'lastFrame'] as const
const MEDIA_CONCURRENCY = 4
/** Lines around an event that can show why it did or did not become a track. */
const FLOW_LINE =
  /track|spawn|birth|gate|suppress|refus|dedup|stationary|parked|drop|shed|session|detect|motion/i
const LOG_BEFORE_MS = 20_000
const LOG_AFTER_MS = 20_000
const LOG_LINES_PER_EVENT = 30

export const TrackFunnelArgsSchema = z.object({
  /** A device id, or a camera name (resolved through `deviceManager.search`). */
  camera: z.union([z.number().int(), z.string().min(1)]),
  /** Local time of the event to drill into, `YYYY-MM-DD HH:mm[:ss]` in `timeZone`. */
  at: z.string().min(1).optional(),
  /** Or the notification (outbox) id, or the start of it. */
  notificationId: z.string().min(1).optional(),
  days: z.number().int().min(1).max(7).optional(),
  /** Restrict the class steps to one detector class (e.g. `person`). */
  className: z.string().min(1).optional(),
  /** IANA zone `at` is written in; default: the machine's. */
  timeZone: z.string().min(1).optional(),
  /** A motion episode counts as turned into a track when one starts within this long after it. */
  matchWindowSec: z.number().int().min(5).max(300).optional(),
  maxMotionEvents: z.number().int().positive().max(5000).optional(),
  maxObjectEvents: z.number().int().positive().max(5000).optional(),
  maxTracks: z.number().int().positive().max(2000).optional(),
  mediaSample: z.number().int().positive().max(100).optional(),
  /** Page of the unmatched-episodes list. */
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(100).optional(),
  /** How many of the newest unmatched episodes get server log lines attached (0 = none). */
  logEvents: z.number().int().min(0).max(10).optional(),
  /** Skip the fleet read behind the comparison with the other cameras. */
  hints: z.boolean().optional(),
})
export type TrackFunnelArgs = z.infer<typeof TrackFunnelArgsSchema>

export interface FunnelOutcome {
  readonly structured: Record<string, unknown>
  readonly report: string
}

/** Whether each sampled track's media index holds the required kinds; `null` = the index could not be read. */
async function readMediaIndex(
  hub: ReadHub,
  tracks: readonly Track[],
): Promise<{ complete: Map<string, boolean>; unreadable: number }> {
  const complete = new Map<string, boolean>()
  let unreadable = 0
  for (let i = 0; i < tracks.length; i += MEDIA_CONCURRENCY) {
    const batch = tracks.slice(i, i + MEDIA_CONCURRENCY)
    const rows = await Promise.all(
      batch.map((t) =>
        attempt(() =>
          readParsed(
            hub,
            'pipelineAnalytics.listTrackMedia',
            { trackId: t.trackId, deviceId: t.deviceId },
            z.array(MediaInfoSchema),
          ),
        ),
      ),
    )
    rows.forEach((r, j) => {
      const track = batch[j]
      if (track === undefined) return
      if (!r.ok) {
        unreadable += 1
        return
      }
      const present = new Set(r.value.filter((m) => m.sizeBytes > 0).map((m) => m.kind))
      complete.set(
        track.trackId,
        MEDIA_KINDS.every((k) => present.has(k)),
      )
    })
  }
  return { complete, unreadable }
}

const failed = (name: string, r: Read<unknown>): string[] => (r.ok ? [] : [`${name}: ${r.reason}`])

export async function trackFunnel(
  hub: ReadHub,
  rawArgs: TrackFunnelArgs,
  now: number = Date.now(),
): Promise<FunnelOutcome> {
  const args = TrackFunnelArgsSchema.parse(rawArgs)
  const days = args.days ?? 3
  const tz = args.timeZone ?? defaultTimeZone()
  if (!isTimeZone(tz)) throw new Error(`unknown time zone "${tz}" (IANA name, e.g. Europe/Rome)`)
  const windowMs = (args.matchWindowSec ?? 30) * 1000
  const since = now - days * DAY_MS
  const camera = await resolveCamera(hub, args.camera)
  const { deviceId } = camera

  let anchorAt: number | null = null
  if (args.at !== undefined) {
    anchorAt = parseLocalTime(args.at, tz)
    if (anchorAt === null)
      throw new Error(`"${args.at}" is not a time: write YYYY-MM-DD HH:mm in ${tz}`)
    if (anchorAt < since || anchorAt > now) {
      throw new Error(`${args.at} (${tz}) is outside the last ${days} day(s): raise days (max 7)`)
    }
  }

  const [density, decisionsRead, status, settings] = await Promise.all([
    attempt(() =>
      readParsed(
        hub,
        'pipelineAnalytics.getEventDensity',
        { deviceId, since, until: now, bucketMs: days * DAY_MS },
        DensitySchema,
      ),
    ),
    attempt(() =>
      readParsed(
        hub,
        'pipelineAnalytics.listBirthDecisions',
        { deviceId, since, limit: LEDGER_READ_LIMIT },
        DecisionRowsSchema,
      ),
    ),
    attempt(() =>
      readParsed(hub, 'pipelineOrchestrator.getCameraStatus', { deviceId }, StatusSchema),
    ),
    readCameraSettings(hub, deviceId),
  ])
  const motionCap = args.maxMotionEvents ?? 2000
  const objectCap = args.maxObjectEvents ?? 3000
  const trackCap = args.maxTracks ?? 1000
  const [motionRead, objectRead, tracksRead, withParkedRead] = await Promise.all([
    attempt(() =>
      readParsed(
        hub,
        'pipelineAnalytics.getMotionEvents',
        { deviceId, since, until: now, limit: motionCap, projection: 'slim' },
        MotionRowsSchema,
      ),
    ),
    attempt(() =>
      readParsed(
        hub,
        'pipelineAnalytics.getObjectEvents',
        {
          deviceId,
          since,
          until: now,
          limit: objectCap,
          projection: 'slim',
          ...(args.className ? { classFilter: args.className } : {}),
        },
        ObjectRowsSchema,
      ),
    ),
    attempt(() => listTracks(hub, deviceId, since, now, trackCap, false, args.className)),
    attempt(() => listTracks(hub, deviceId, since, now, trackCap, true, args.className)),
  ])

  const decisions = decisionsRead.ok ? decisionsRead.value : null
  const episodes = motionRead.ok ? motionRead.value : null
  const objects = objectRead.ok ? objectRead.value : null
  const tracks = tracksRead.ok ? tracksRead.value.tracks : null
  const passageIds = new Set(tracks?.map((t) => t.trackId))
  const parked =
    tracksRead.ok && withParkedRead.ok
      ? withParkedRead.value.tracks.filter((t) => isPassage(t) && !passageIds.has(t.trackId))
      : null
  const passages = tracks?.filter(isPassage) ?? null

  const mediaSample = args.mediaSample ?? 60
  let media = new Map<string, boolean>()
  let mediaUnreadable = 0
  if (passages !== null) {
    const closed = passages.filter((t) => t.active !== true)
    const stride = Math.max(1, Math.ceil(closed.length / mediaSample))
    const sampled = closed.filter((_, i) => i % stride === 0).slice(0, mediaSample)
    const read = await readMediaIndex(hub, sampled)
    media = read.complete
    mediaUnreadable = read.unreadable
  }

  const funnels = buildClassFunnels({
    objects: objects ?? [],
    decisions,
    tracks: passages,
    parked,
    media,
    className: args.className,
  })

  const wanted =
    passages?.filter((t) => args.className === undefined || t.className === args.className) ?? null
  const matches =
    episodes !== null && wanted !== null
      ? matchEpisodes(episodes, wanted, decisions ?? [], windowMs)
      : null
  const withTrack = matches?.filter((m) => m.tracks.length > 0) ?? null
  const decidedNoTrack =
    matches?.filter((m) => m.tracks.length === 0 && m.decisions.length > 0) ?? null
  const noDecision =
    matches?.filter((m) => m.tracks.length === 0 && m.decisions.length === 0) ?? null
  const unmatchedSorted = (matches?.filter((m) => m.tracks.length === 0) ?? []).toSorted(
    (a, b) => b.episode.timestamp - a.episode.timestamp,
  )
  const offset = args.offset ?? 0
  const limit = args.limit ?? 30
  const page = unmatchedSorted.slice(offset, offset + limit)

  const macro = args.className === undefined ? null : macroClassOf(args.className)
  const gate = decisions === null ? null : rankGateReasons(decisions, settings)
  const switchedOff = status.ok ? (status.value.switchedOff ?? []) : null
  const cameraState = status.ok
    ? {
        read: true,
        switchedOff: switchedOff ?? [],
        detectionAssignment: status.value.assignment?.reasons?.detection ?? null,
        detection: status.value.detection ?? null,
        recordingMode: status.value.recording?.mode ?? null,
        note: 'current state only; the hub keeps no history of a switch or of a session that did not run',
      }
    : { read: false, reason: status.reason }

  // Server log lines: the source is resolved once, then one slice per event.
  const logSource = await pickLogSource(hub)
  const readLogsAround = async (atMs: number): Promise<LogExcerpt> => {
    if ('reason' in logSource) return { read: false, reason: logSource.reason }
    return readLogExcerpt(
      hub,
      {
        deviceId,
        from: atMs - LOG_BEFORE_MS,
        to: atMs + LOG_AFTER_MS,
        match: FLOW_LINE,
        cap: LOG_LINES_PER_EVENT,
        timeZone: tz,
      },
      logSource.source,
    )
  }
  const logEventCount = args.logEvents ?? 5
  const eventLogs = await Promise.all(
    unmatchedSorted.slice(0, logEventCount).map(async (m) => ({
      at: formatLocalTime(m.episode.timestamp, tz),
      atMs: m.episode.timestamp,
      logs: await readLogsAround(m.episode.timestamp),
    })),
  )

  let ledger: Record<string, unknown>
  let hintsOut: Record<string, unknown>
  let hintItems: { text: string }[] = []
  if (args.hints === false) {
    ledger = { cameraRows: decisions?.length ?? null }
    hintsOut = { skipped: 'hints: false' }
  } else {
    const fleet = await attempt(() =>
      readParsed(
        hub,
        'pipelineAnalytics.listBirthDecisions',
        { since, limit: LEDGER_READ_LIMIT },
        DecisionRowsSchema,
      ),
    )
    if (fleet.ok) {
      const rows = fleet.value
      const oldest = rows.at(-1)?.at ?? since
      const fleetFrom = rows.length >= LEDGER_READ_LIMIT ? oldest : since
      const spanDays = Math.max((now - fleetFrom) / DAY_MS, 1 / 24)
      const horizonDays = Math.round((LEDGER_CAP_ROWS / (rows.length / spanDays)) * 10) / 10
      ledger = {
        capRows: LEDGER_CAP_ROWS,
        retention: 'by row count, fleet-wide, oldest trimmed first, never by age',
        estimatedHorizonDays: rows.length === 0 ? null : horizonDays,
        coversWindow: rows.length === 0 ? null : horizonDays >= days,
        cameraRows: decisions?.length ?? null,
        cameraRowsTruncated: decisions === null ? null : decisions.length >= LEDGER_READ_LIMIT,
        cameraOldestRow: decisions?.at(-1) ? formatLocalTime(decisions.at(-1)?.at ?? 0, tz) : null,
      }
      const result = clusterHints(deviceId, rows, settings, args.className)
      hintItems = result.hints
      hintsOut = {
        comparedWith: `${result.camerasCompared} other cameras with enough decisions per class`,
        items: result.hints,
      }
    } else {
      ledger = {
        cameraRows: decisions?.length ?? null,
        fleetRead: { read: false, reason: fleet.reason },
      }
      hintsOut = { skipped: `the fleet ledger read failed: ${fleet.reason}` }
    }
  }

  const drill =
    anchorAt !== null || args.notificationId !== undefined
      ? await drillDown(hub, deviceId, anchorAt, args.notificationId, {
          since,
          until: now,
          windowMs,
          tz,
          episodes,
          objects,
          tracks: passages,
          decisions,
          readLogs: readLogsAround,
        })
      : null

  const unreadable = [
    ...failed('event density', density),
    ...failed('birth decisions', decisionsRead),
    ...failed('camera status', status),
    ...failed('motion events', motionRead),
    ...failed('object events', objectRead),
    ...failed('tracks', tracksRead),
    ...failed('tracks incl. parked', withParkedRead),
    ...(settings.unreadable === null ? [] : [`settings: ${settings.unreadable}`]),
    ...('reason' in logSource ? [`server logs: ${logSource.reason}`] : []),
  ]
  const totals = density.ok
    ? density.value.reduce(
        (acc, b) => ({ motion: acc.motion + b.motion, object: acc.object + b.object }),
        { motion: 0, object: 0 },
      )
    : null
  const noDecisionCount = noDecision?.length ?? null
  const nearest = (at: number): string | ReturnType<typeof nearestDecision> =>
    decisions === null
      ? 'ledger not read'
      : (nearestDecision(at, decisions, 5 * 60_000) ?? 'no decision recorded')

  const structured = {
    camera: { deviceId, name: camera.name },
    window: {
      days,
      since: formatLocalTime(since, tz),
      until: formatLocalTime(now, tz),
      timeZone: tz,
      timeZoneNote: timeZoneNote(args.timeZone),
      matchWindowSec: windowMs / 1000,
    },
    ...(unreadable.length > 0 ? { unreadable } : {}),
    funnel: {
      motion: {
        episodesTotal: totals?.motion ?? null,
        episodesRead: episodes?.length ?? null,
        episodesWithTrack: withTrack?.length ?? null,
        episodesWithDecisionNoTrack: decidedNoTrack?.length ?? null,
        episodesNoDecision: noDecisionCount,
        trackedPct: matches === null ? null : pct(withTrack?.length ?? 0, matches.length),
      },
      objectEventsTotal: totals?.object ?? null,
      objectEventsRead: objects?.length ?? null,
      media: {
        required: MEDIA_KINDS,
        sampled: media.size,
        unreadable: mediaUnreadable,
      },
      classes: funnels,
      tracks: {
        read: passages?.length ?? null,
        truncated: tracksRead.ok ? tracksRead.value.truncated : null,
        parkedPromoted: parked?.length ?? null,
      },
    },
    whyNot: {
      birthCandidatesSuppressed: gate?.suppressed ?? null,
      bornWithoutMeasurement: gate?.bornUnmeasured ?? [],
      beforeAnyCandidate: {
        unit: 'motion episodes with no track and no decision at all',
        count: noDecisionCount,
        sharePct: matches === null ? null : pct(noDecisionCount ?? 0, matches.length),
        recorded: false,
        possibleCauses: preGateCauses(macro).map((c) => ({
          ...c,
          recorded: false,
          settings: describeSettings(settings, c.settings),
        })),
      },
      cameraState,
    },
    matching: {
      unmatchedEpisodes: {
        total: unmatchedSorted.length,
        offset,
        returned: page.length,
        nextOffset: offset + page.length < unmatchedSorted.length ? offset + page.length : null,
        events: page.map((m) => ({
          at: formatLocalTime(m.episode.timestamp, tz),
          atMs: m.episode.timestamp,
          trigger: m.episode.triggeredBy?.kind ?? null,
          regions: m.episode.regionCount ?? null,
          decisionsInWindow: m.decisions.length,
          nearestDecision: nearest(m.episode.timestamp),
        })),
      },
    },
    logs: eventLogs,
    ledger,
    comparison: hintsOut,
    ...(drill === null ? {} : { drillDown: drill }),
    notRecorded: [
      'pre-gate refusals (score floor, area floor, zone filter, parked, dedup, unconfirmed spawn): log lines only, in the excerpts when the log source holds them',
      'shed / dropped frames: live counters, not a history',
      'whether a detection session ran for an episode (on-motion detach): not recorded',
      'a function switch and when it was changed: current state only',
    ],
  }
  const report = buildFunnelReport({
    camera: { deviceId, name: camera.name },
    window: structured.window,
    totals,
    episodesRead: episodes?.length ?? null,
    withTrack: withTrack?.length ?? null,
    decidedNoTrack: decidedNoTrack?.length ?? null,
    noDecision: noDecisionCount,
    funnels,
    suppressed: gate?.suppressed ?? null,
    bornUnmeasured: gate?.bornUnmeasured ?? [],
    cameraState: { switchedOff: switchedOff, read: status.ok },
    unmatched: page.map((m) => ({
      at: formatLocalTime(m.episode.timestamp, tz),
      trigger: m.episode.triggeredBy?.kind ?? null,
      nearest: nearest(m.episode.timestamp),
    })),
    unmatchedTotal: unmatchedSorted.length,
    eventLogs,
    drill,
    comparison: hintItems.map((h) => h.text),
    unreadable,
    notRecorded: structured.notRecorded,
  })
  return { structured, report }
}
