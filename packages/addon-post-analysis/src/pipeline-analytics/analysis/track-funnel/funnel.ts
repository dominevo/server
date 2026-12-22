/**
 * `getTrackFunnel`: why do events not become tracks, per camera.
 *
 * Joins what this addon keeps, read-only and bounded: motion episodes and object
 * events (exact totals from `getEventDensity`), the birth-decision ledger, the
 * camera's tracks (parked ones too) with a presence-only media probe, plus the
 * orchestrator's camera status and settings and a delivered notification
 * through the ports the addon wires from `ctx.api`.
 *
 * What the hub does NOT store is said so: a refusal BEFORE a birth candidate
 * exists is a log line, never a record, and the result marks those steps as not
 * recorded instead of reading silence as "never happened". A read that failed
 * is a reason and a `null`, never a zero. The analysis reports; it proposes no change.
 */
import type {
  BirthDecisionQueryInput,
  CameraStatus,
  EventDensityBucket,
  TrackFunnelInput,
  TrackFunnelResult,
} from '@dominevo/types'
import { TrackFunnelInputSchema } from '@dominevo/types'
import { attempt, type CameraCandidate, DAY_MS, pct, type Read, resolveCamera } from '../read.js'
import {
  defaultTimeZone,
  formatLocalTime,
  isTimeZone,
  parseLocalTime,
  timeZoneNote,
} from '../time.js'
import {
  buildClassFunnels,
  clusterHints,
  type Decision,
  type Episode,
  type FunnelTrack,
  isPassage,
  listTracks,
  matchEpisodes,
  type NearestDecision,
  nearestDecision,
  type ObjectRow,
  rankGateReasons,
} from './core.js'
import { drillDown, type NotificationPorts } from './drilldown.js'
import {
  describeSettings,
  macroClassOf,
  preGateCauses,
  readCameraSettings,
  type SettingsContributionPorts,
} from './settings.js'

const LEDGER_CAP_ROWS = 30_000
const LEDGER_READ_LIMIT = 5000
const MEDIA_KINDS = ['thumbnail', 'firstFrame', 'lastFrame'] as const
const MEDIA_CONCURRENCY = 4

/** Everything the funnel reads. The addon wires its own stores and `ctx.api` into these. */
export interface TrackFunnelPorts extends NotificationPorts, SettingsContributionPorts {
  /** Cameras whose name matches `text`, bounded by the wiring (more than one hit is refused with the candidates). */
  readonly searchCameras: (text: string) => Promise<readonly CameraCandidate[]>
  readonly getEventDensity: (input: {
    deviceId: number
    since: number
    until: number
    bucketMs: number
  }) => Promise<readonly Pick<EventDensityBucket, 'motion' | 'object'>[]>
  readonly listBirthDecisions: (input: BirthDecisionQueryInput) => Promise<readonly Decision[]>
  readonly getCameraStatus: (
    deviceId: number,
  ) => Promise<Pick<CameraStatus, 'switchedOff' | 'assignment' | 'detection' | 'recording'>>
  readonly getMotionEvents: (input: {
    deviceId: number
    since: number
    until: number
    limit: number
    projection: 'slim'
  }) => Promise<readonly Episode[]>
  readonly getObjectEvents: (input: {
    deviceId: number
    since: number
    until: number
    limit: number
    projection: 'slim'
    classFilter?: string
  }) => Promise<readonly ObjectRow[]>
  readonly listRecentTracks: (input: {
    deviceIds: number[]
    since: number
    until: number
    limit: number
    cursor?: string
    projection: 'slim'
    includeStationary: boolean
    classes?: string[]
  }) => Promise<{ readonly tracks: readonly FunnelTrack[]; readonly nextCursor: string | null }>
  readonly listTrackMedia: (input: {
    trackId: string
    deviceId: number
  }) => Promise<readonly { readonly kind: string; readonly sizeBytes: number }[]>
}

/** Whether each sampled track's media index holds the required kinds; unreadable ones are counted, not guessed. */
async function readMediaIndex(
  ports: TrackFunnelPorts,
  tracks: readonly FunnelTrack[],
): Promise<{ complete: Map<string, boolean>; unreadable: number }> {
  const complete = new Map<string, boolean>()
  let unreadable = 0
  for (let i = 0; i < tracks.length; i += MEDIA_CONCURRENCY) {
    const batch = tracks.slice(i, i + MEDIA_CONCURRENCY)
    const rows = await Promise.all(
      batch.map((t) =>
        attempt(() => ports.listTrackMedia({ trackId: t.trackId, deviceId: t.deviceId })),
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
  ports: TrackFunnelPorts,
  rawInput: TrackFunnelInput,
  now: number = Date.now(),
): Promise<TrackFunnelResult> {
  const args = TrackFunnelInputSchema.parse(rawInput)
  const days = args.days ?? 3
  const tz = args.timeZone ?? defaultTimeZone()
  if (!isTimeZone(tz)) throw new Error(`unknown time zone "${tz}" (IANA name, e.g. Europe/Rome)`)
  const windowMs = (args.matchWindowSec ?? 30) * 1000
  const since = now - days * DAY_MS
  const camera = await resolveCamera(ports.searchCameras, args.camera)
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
    attempt(() => ports.getEventDensity({ deviceId, since, until: now, bucketMs: days * DAY_MS })),
    attempt(() => ports.listBirthDecisions({ deviceId, since, limit: LEDGER_READ_LIMIT })),
    attempt(() => ports.getCameraStatus(deviceId)),
    readCameraSettings(ports, deviceId),
  ])
  const motionCap = args.maxMotionEvents ?? 2000
  const objectCap = args.maxObjectEvents ?? 3000
  const trackCap = args.maxTracks ?? 1000
  const trackPage =
    (includeStationary: boolean) =>
    (page: { limit: number; cursor?: string; includeStationary: boolean }) =>
      ports.listRecentTracks({
        deviceIds: [deviceId],
        since,
        until: now,
        projection: 'slim',
        ...page,
        includeStationary,
        ...(args.className ? { classes: [args.className] } : {}),
      })
  const [motionRead, objectRead, tracksRead, withParkedRead] = await Promise.all([
    attempt(() =>
      ports.getMotionEvents({
        deviceId,
        since,
        until: now,
        limit: motionCap,
        projection: 'slim',
      }),
    ),
    attempt(() =>
      ports.getObjectEvents({
        deviceId,
        since,
        until: now,
        limit: objectCap,
        projection: 'slim',
        ...(args.className ? { classFilter: args.className } : {}),
      }),
    ),
    attempt(() => listTracks(trackPage(false), trackCap, false)),
    attempt(() => listTracks(trackPage(true), trackCap, true)),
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
    const read = await readMediaIndex(ports, sampled)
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
  const cameraState: TrackFunnelResult['whyNot']['cameraState'] = status.ok
    ? {
        read: true,
        switchedOff: [...(status.value.switchedOff ?? [])],
        detectionAssignment: status.value.assignment?.reasons?.detection ?? null,
        detection:
          status.value.detection === null || status.value.detection === undefined
            ? null
            : {
                phase: status.value.detection.phase,
                configuredFps: status.value.detection.configuredFps,
                actualFps: status.value.detection.actualFps,
                queueDepth: status.value.detection.queueDepth,
              },
        recordingMode: status.value.recording?.mode ?? null,
        note: 'current state only; the hub keeps no history of a switch or of a session that did not run',
      }
    : { read: false, reason: status.reason }

  let ledger: TrackFunnelResult['ledger']
  let comparison: TrackFunnelResult['comparison']
  if (args.hints === false) {
    ledger = { cameraRows: decisions?.length ?? null }
    comparison = { skipped: 'hints: false' }
  } else {
    const fleet = await attempt(() => ports.listBirthDecisions({ since, limit: LEDGER_READ_LIMIT }))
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
      comparison = {
        comparedWith: `${result.camerasCompared} other cameras with enough decisions per class`,
        items: result.hints,
      }
    } else {
      ledger = {
        cameraRows: decisions?.length ?? null,
        fleetRead: { read: false, reason: fleet.reason },
      }
      comparison = { skipped: `the fleet ledger read failed: ${fleet.reason}` }
    }
  }

  const drill =
    anchorAt !== null || args.notificationId !== undefined
      ? await drillDown(ports, deviceId, anchorAt, args.notificationId, {
          since,
          until: now,
          windowMs,
          tz,
          episodes,
          objects,
          tracks: passages,
          decisions,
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
  ]
  const totals = density.ok
    ? density.value.reduce(
        (acc, b) => ({ motion: acc.motion + b.motion, object: acc.object + b.object }),
        { motion: 0, object: 0 },
      )
    : null
  const noDecisionCount = noDecision?.length ?? null
  const nearest = (at: number): NearestDecision | string =>
    decisions === null
      ? 'ledger not read'
      : (nearestDecision(at, decisions, 5 * 60_000) ?? 'no decision recorded')

  return {
    camera: { deviceId, name: camera.name },
    window: {
      days,
      since: formatLocalTime(since, tz),
      until: formatLocalTime(now, tz),
      sinceMs: since,
      untilMs: now,
      timeZone: tz,
      timeZoneNote: timeZoneNote(args.timeZone),
      matchWindowSec: windowMs / 1000,
    },
    unreadable,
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
        required: [...MEDIA_KINDS],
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
      bornWithoutMeasurement: gate?.bornUnmeasured ?? null,
      beforeAnyCandidate: {
        unit: 'motion episodes with no track and no decision at all',
        count: noDecisionCount,
        sharePct: matches === null ? null : pct(noDecisionCount ?? 0, matches.length),
        recorded: false,
        possibleCauses: preGateCauses(macro).map((c) => ({
          ...c,
          recorded: false as const,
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
          regions: m.episode.regionCount,
          decisionsInWindow: m.decisions.length,
          nearestDecision: nearest(m.episode.timestamp),
        })),
      },
    },
    logs: {
      notAvailable: `server log lines are not part of this method: read them with the logs tool for deviceId ${deviceId} around each atMs (a refusal before a birth candidate exists is only a log line)`,
    },
    ledger,
    comparison,
    ...(drill === null ? {} : { drillDown: drill }),
    notRecorded: [
      'pre-gate refusals (score floor, area floor, zone filter, parked, dedup, unconfirmed spawn): log lines only, not read by this method',
      'shed / dropped frames: live counters, not a history',
      'whether a detection session ran for an episode (on-motion detach): not recorded',
      'a function switch and when it was changed: current state only',
    ],
  }
}
