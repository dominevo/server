/**
 * The pure core of `track_funnel`: wire slices, matching of motion episodes to
 * tracks and birth decisions, the per-class funnel, the ranked gate reasons and
 * the comparison with the other cameras of the cluster. No hub access here.
 */
import { parseWire, RecentTracksPageSchema, type Track } from '@dominevo/develop'
import { z } from 'zod'
import { median, pct } from '../analysis/read.js'
import type { ReadHub } from '../analysis/read-hub.js'
import {
  type CameraSettings,
  describeSettings,
  gateReasonMeaning,
  gateReasonSettings,
  type SettingReading,
} from './settings.js'

/** A motion episode may be recorded a little AFTER the subject first shows: look this far back. */
const LEAD_MS = 10_000
const TRACK_PAGE = 500
const MIN_CAMERAS_FOR_MEDIAN = 3
const MIN_DECISIONS_FOR_MEDIAN = 20
const HINT_MARGIN_PP = 15
const HINT_MIN_COUNT = 10
const MAX_HINTS = 8

export const DensitySchema = z.array(
  z.looseObject({ motion: z.number(), object: z.number(), audio: z.number() }),
)
export const MotionRowsSchema = z.array(
  z.looseObject({
    id: z.number(),
    timestamp: z.number(),
    regionCount: z.number().optional(),
    triggeredBy: z.looseObject({ kind: z.string() }).optional(),
  }),
)
export const ObjectRowsSchema = z.array(
  z.looseObject({
    id: z.number(),
    timestamp: z.number(),
    className: z.string(),
    trackId: z.string().optional(),
    spawnRefused: z.string().optional(),
  }),
)
export const DecisionRowsSchema = z.array(
  z.looseObject({
    id: z.string(),
    at: z.number(),
    deviceId: z.number(),
    sourceTrackId: z.string(),
    className: z.string(),
    verdict: z.enum(['confirmed', 'suppressed', 'exhausted-fallback']),
    reason: z.string().nullable().optional(),
    bestScore: z.number().nullable().optional(),
    appliedMinConfidence: z.number().nullable().optional(),
    firstSeen: z.number().nullable().optional(),
    birthLatencyMs: z.number().nullable().optional(),
  }),
)
export const StatusSchema = z.looseObject({
  switchedOff: z.array(z.string()).optional(),
  assignment: z
    .looseObject({ reasons: z.looseObject({ detection: z.string().optional() }).optional() })
    .optional(),
  detection: z
    .looseObject({
      phase: z.string().optional(),
      configuredFps: z.number().optional(),
      actualFps: z.number().optional(),
      queueDepth: z.number().optional(),
    })
    .nullable()
    .optional(),
  recording: z.looseObject({ mode: z.string().optional() }).nullable().optional(),
})
export const HistorySchema = z.looseObject({
  entries: z.array(
    z.looseObject({
      id: z.string(),
      ruleId: z.string(),
      ruleName: z.string(),
      delivery: z.string().optional(),
      deviceId: z.number(),
      recordKind: z.string(),
      recordId: z.string(),
      trackId: z.string().optional(),
      status: z.string(),
      createdAt: z.number(),
      title: z.string().optional(),
      subject: z
        .looseObject({
          className: z.string().optional(),
          confidence: z.number().optional(),
          timestamp: z.number().optional(),
          zones: z.array(z.string()).optional(),
        })
        .optional(),
    }),
  ),
})
export const RuleSchema = z.looseObject({
  rule: z
    .looseObject({
      name: z.string(),
      enabled: z.boolean().optional(),
      conditions: z.record(z.string(), z.unknown()).optional(),
      throttle: z.record(z.string(), z.unknown()).optional(),
    })
    .nullable(),
})

export type Episode = z.infer<typeof MotionRowsSchema>[number]
export type ObjectRow = z.infer<typeof ObjectRowsSchema>[number]
export type Decision = z.infer<typeof DecisionRowsSchema>[number]

export async function listTracks(
  hub: ReadHub,
  deviceId: number,
  since: number,
  until: number,
  cap: number,
  includeStationary: boolean,
  className: string | undefined,
): Promise<{ tracks: Track[]; truncated: boolean }> {
  const tracks: Track[] = []
  let cursor: string | undefined
  while (tracks.length < cap) {
    const raw = await hub.query('pipelineAnalytics.listRecentTracks', {
      deviceIds: [deviceId],
      since,
      until,
      limit: Math.min(TRACK_PAGE, cap - tracks.length),
      projection: 'slim',
      includeStationary,
      ...(className ? { classes: [className] } : {}),
      ...(cursor ? { cursor } : {}),
    })
    const page = parseWire(RecentTracksPageSchema, raw, 'pipelineAnalytics.listRecentTracks')
    tracks.push(...page.tracks)
    cursor = page.nextCursor ?? undefined
    if (!cursor || page.tracks.length === 0) return { tracks, truncated: false }
  }
  return { tracks, truncated: cursor !== undefined }
}

export const isPassage = (t: Track): boolean =>
  !(
    t.trackId.startsWith('pa-synth-') ||
    t.source === 'synthetic' ||
    t.source === 'sensor' ||
    t.source === 'audio' ||
    t.className === 'switch' ||
    t.className === 'audio'
  )

// ── matching (pure) ────────────────────────────────────────────────────────

export interface EpisodeMatch {
  readonly episode: Episode
  readonly tracks: Track[]
  readonly decisions: Decision[]
}

/**
 * Each motion episode against the tracks that overlap [at - lead, at + window]
 * and the verdicts taken in that interval. A track found through its own id
 * (`sourceTrackId`) counts too: the verdict can land after the interval.
 */
export function matchEpisodes(
  episodes: readonly Episode[],
  tracks: readonly Track[],
  decisions: readonly Decision[],
  windowMs: number,
): EpisodeMatch[] {
  return episodes.map((episode) => {
    const from = episode.timestamp - LEAD_MS
    const to = episode.timestamp + windowMs
    const near = tracks.filter((t) => t.firstSeen <= to && t.lastSeen >= from)
    const ids = new Set(near.map((t) => t.trackId))
    const decided = decisions.filter(
      (d) => (d.at >= from && d.at <= to) || ids.has(d.sourceTrackId),
    )
    return { episode, tracks: near, decisions: decided }
  })
}

export interface NearestDecision {
  readonly verdict: Decision['verdict']
  readonly reason: string | null
  readonly className: string
  readonly deltaSec: number
  readonly bestScore: number | null
  readonly appliedMinConfidence: number | null
}

/** The decision closest in time to `at`, within `withinMs`; `null` = none recorded. */
export function nearestDecision(
  at: number,
  decisions: readonly Decision[],
  withinMs: number,
): NearestDecision | null {
  let best: Decision | null = null
  for (const d of decisions) {
    if (Math.abs(d.at - at) > withinMs) continue
    if (best === null || Math.abs(d.at - at) < Math.abs(best.at - at)) best = d
  }
  if (best === null) return null
  return {
    verdict: best.verdict,
    reason: best.reason ?? null,
    className: best.className,
    deltaSec: Math.round((best.at - at) / 1000),
    bestScore: best.bestScore ?? null,
    appliedMinConfidence: best.appliedMinConfidence ?? null,
  }
}

// ── funnel (pure) ──────────────────────────────────────────────────────────

export interface ClassFunnel {
  readonly className: string
  readonly objectEvents: number
  readonly objectEventSubjects: number
  readonly candidates: number | null
  readonly confirmed: number | null
  readonly exhaustedFallback: number | null
  readonly suppressed: number | null
  readonly tracksBorn: number | null
  readonly tracksParked: number | null
  readonly mediaChecked: number
  readonly mediaComplete: number
  readonly conversionPct: {
    readonly candidateToPassedGate: number | null
    readonly passedGateToTrack: number | null
    readonly trackToCompleteMedia: number | null
  }
}

interface FunnelInput {
  readonly objects: readonly ObjectRow[]
  readonly decisions: readonly Decision[] | null
  readonly tracks: readonly Track[] | null
  readonly parked: readonly Track[] | null
  readonly media: ReadonlyMap<string, boolean>
  readonly className: string | undefined
}

export function buildClassFunnels(input: FunnelInput): ClassFunnel[] {
  const classes = new Set<string>()
  for (const o of input.objects) classes.add(o.className)
  for (const d of input.decisions ?? []) classes.add(d.className)
  for (const t of input.tracks ?? []) if (isPassage(t)) classes.add(t.className)
  const wanted = [...classes].filter((c) => input.className === undefined || c === input.className)
  return wanted.toSorted().map((className) => {
    const objs = input.objects.filter((o) => o.className === className)
    const subjects = new Set(objs.flatMap((o) => (o.trackId ? [o.trackId] : [])))
    const rows = input.decisions?.filter((d) => d.className === className) ?? null
    const born = input.tracks?.filter((t) => isPassage(t) && t.className === className) ?? null
    const confirmed = rows?.filter((d) => d.verdict === 'confirmed').length ?? null
    const fallback = rows?.filter((d) => d.verdict === 'exhausted-fallback').length ?? null
    const suppressed = rows?.filter((d) => d.verdict === 'suppressed').length ?? null
    const passed = confirmed === null || fallback === null ? null : confirmed + fallback
    const checked = born?.filter((t) => input.media.has(t.trackId)) ?? []
    const complete = checked.filter((t) => input.media.get(t.trackId) === true).length
    return {
      className,
      objectEvents: objs.length,
      objectEventSubjects: subjects.size,
      candidates: rows?.length ?? null,
      confirmed,
      exhaustedFallback: fallback,
      suppressed,
      tracksBorn: born?.length ?? null,
      tracksParked:
        input.parked === null ? null : input.parked.filter((t) => t.className === className).length,
      mediaChecked: checked.length,
      mediaComplete: complete,
      conversionPct: {
        candidateToPassedGate: rows === null || passed === null ? null : pct(passed, rows.length),
        passedGateToTrack: passed === null || born === null ? null : pct(born.length, passed),
        trackToCompleteMedia: checked.length === 0 ? null : pct(complete, checked.length),
      },
    }
  })
}

// ── why-not (pure) ─────────────────────────────────────────────────────────

export interface WhyNotEntry {
  readonly reason: string
  readonly meaning: string
  readonly count: number | null
  readonly sharePct: number | null
  /** Whether the hub keeps a record of this reason, or only a sampled log line. */
  readonly recorded: boolean
  readonly settings: SettingReading[]
}

/** The confirmation gate's recorded reasons on suppressed (and fallback-exhausted) candidates, ranked. */
export function rankGateReasons(
  decisions: readonly Decision[],
  settings: CameraSettings,
): { suppressed: WhyNotEntry[]; bornUnmeasured: WhyNotEntry[] } {
  const build = (verdict: Decision['verdict']): WhyNotEntry[] => {
    const rows = decisions.filter((d) => d.verdict === verdict)
    const counts = new Map<string, number>()
    for (const d of rows)
      counts.set(d.reason ?? 'unspecified', (counts.get(d.reason ?? 'unspecified') ?? 0) + 1)
    return [...counts.entries()]
      .toSorted((a, b) => b[1] - a[1])
      .map(([reason, count]) => ({
        reason,
        meaning: gateReasonMeaning(reason),
        count,
        sharePct: pct(count, rows.length),
        recorded: true,
        settings: describeSettings(settings, gateReasonSettings(reason)),
      }))
  }
  return { suppressed: build('suppressed'), bornUnmeasured: build('exhausted-fallback') }
}

// ── hints against the cluster ──────────────────────────────────────────────

interface Hint {
  readonly text: string
  readonly settings: SettingReading[]
}

interface FleetStat {
  readonly total: number
  readonly suppressedPct: number
  readonly byReasonPct: ReadonlyMap<string, number>
}

function statOf(rows: readonly Decision[]): FleetStat {
  const suppressed = rows.filter((d) => d.verdict === 'suppressed')
  const reasons = new Map<string, number>()
  for (const d of suppressed)
    reasons.set(d.reason ?? 'unspecified', (reasons.get(d.reason ?? 'unspecified') ?? 0) + 1)
  return {
    total: rows.length,
    suppressedPct: pct(suppressed.length, rows.length) ?? 0,
    byReasonPct: new Map([...reasons.entries()].map(([r, n]) => [r, pct(n, rows.length) ?? 0])),
  }
}

/** Where this camera loses more candidates at the gate than the cameras of the cluster do, per class. */
export function clusterHints(
  deviceId: number,
  fleet: readonly Decision[],
  settings: CameraSettings,
  className: string | undefined,
): { hints: Hint[]; camerasCompared: number } {
  const classes = new Set(fleet.filter((d) => d.deviceId === deviceId).map((d) => d.className))
  const hints: Hint[] = []
  let compared = 0
  for (const cls of [...classes].filter((c) => className === undefined || c === className)) {
    const perCamera = new Map<number, Decision[]>()
    for (const d of fleet)
      if (d.className === cls) perCamera.set(d.deviceId, [...(perCamera.get(d.deviceId) ?? []), d])
    const mine = perCamera.get(deviceId) ?? []
    const others = [...perCamera.entries()].filter(
      ([id, rows]) => id !== deviceId && rows.length >= MIN_DECISIONS_FOR_MEDIAN,
    )
    compared = Math.max(compared, others.length)
    if (others.length < MIN_CAMERAS_FOR_MEDIAN || mine.length < HINT_MIN_COUNT) continue
    const myStat = statOf(mine)
    const otherStats = others.map(([, rows]) => statOf(rows))
    const reasons = new Set(
      mine.filter((d) => d.verdict === 'suppressed').map((d) => d.reason ?? 'unspecified'),
    )
    for (const reason of reasons) {
      const mineShare = myStat.byReasonPct.get(reason) ?? 0
      const med = median(otherStats.map((s) => s.byReasonPct.get(reason) ?? 0)) ?? 0
      const count = mine.filter(
        (d) => d.verdict === 'suppressed' && (d.reason ?? 'unspecified') === reason,
      ).length
      if (count >= HINT_MIN_COUNT && mineShare - med >= HINT_MARGIN_PP) {
        hints.push({
          text: `${cls}: ${mineShare}% of ${myStat.total} birth candidates were suppressed as "${reason}" (${count}), the median of ${others.length} other cameras is ${med}% — ${gateReasonMeaning(reason)}`,
          settings: describeSettings(settings, gateReasonSettings(reason)),
        })
      }
    }
  }
  return { hints: hints.slice(0, MAX_HINTS), camerasCompared: compared }
}
