/**
 * `occupancy_audit`: why did zone occupancy for a camera and zone flip, and was
 * it real?
 *
 * Over a window it reads, through the hub's public API only: the zone and its
 * live reading (`zones.listZones`, `zoneAnalytics.getCurrentSnapshot`, which
 * also lists the parked-object registry's CURRENT entries), the committed
 * occupancy edges and the notifications they fired (`notificationRules.getHistory`),
 * the rules that listen to the zone (`listRules`), the 5-minute occupancy series
 * (`pipelineAnalytics.readLongTermSeries`) for edges no rule heard, the tracks
 * that crossed the zone (`pipelineAnalytics.listTracks` with the zone as filter),
 * and the server log lines (`logs.query`) for the registry's history and the
 * flow around each flip. What none of these expose is listed under
 * `notAvailable`, never filled in. The tool reports; it proposes no change.
 */
import { z } from 'zod'
import { type LogExcerpt, pickLogSource, readLogEntries, readLogExcerpt } from '../analysis/logs.js'
import { attempt, type Read, readParsed, resolveCamera } from '../analysis/read.js'
import type { ReadHub } from '../analysis/read-hub.js'
import {
  defaultTimeZone,
  formatLocalTime,
  isTimeZone,
  parseLocalTime,
  timeZoneNote,
} from '../analysis/time.js'
import {
  edgesFromHistory,
  edgesFromSeries,
  HistoryEntrySchema,
  LtsBucketsSchema,
  type NotificationEdge,
  type OccupancyFlip,
  unexplainedSeriesEdges,
} from './edges.js'
import { pointInPolygon, type RegistryEvent, registryEvents } from './registry.js'
import { type AuditedFlip, buildOccupancyReport } from './report.js'
import { judgeFlip, type ZoneTrack } from './verdict.js'

const HOUR_MS = 3_600_000
const HISTORY_LIMIT = 500
const TRACK_LIMIT = 500
const REGISTRY_LOG_PAGES = 6
const FLOW_LINE = /occupan|stationary|departure|strike|retire|promot|confirmation|burst/i
const LOG_BEFORE_MS = 120_000
const LOG_AFTER_MS = 30_000
const LTS_SCOPE_CLASS_SEPARATOR = '|'
const LTS_LIMIT = 2000

export const OccupancyAuditArgsSchema = z.object({
  /** A device id, or a camera name. */
  camera: z.union([z.number().int(), z.string().min(1)]),
  /** A zone id or name; optional when the camera has one zone. */
  zone: z.string().min(1).optional(),
  /** Restrict to one object class (e.g. `vehicle`). */
  className: z.string().min(1).optional(),
  /** Window length, ending now (default 24, max 168). */
  hours: z.number().int().min(1).max(168).optional(),
  /** Centre the window on this local time, `YYYY-MM-DD HH:mm[:ss]` in `timeZone`; with `aroundMinutes`. */
  at: z.string().min(1).optional(),
  aroundMinutes: z.number().int().min(1).max(720).optional(),
  timeZone: z.string().min(1).optional(),
  /** Flips analysed in detail, newest first (default 25, max 60). */
  maxFlips: z.number().int().min(1).max(60).optional(),
  /** Log lines kept around each flip (default 30, max 80). */
  logLinesPerFlip: z.number().int().min(0).max(80).optional(),
})
export type OccupancyAuditArgs = z.infer<typeof OccupancyAuditArgsSchema>

const ZoneListSchema = z.array(
  z.looseObject({
    id: z.string(),
    name: z.string(),
    polygon: z.array(z.looseObject({ x: z.number(), y: z.number() })).optional(),
  }),
)
const SnapshotSchema = z
  .looseObject({
    ts: z.number(),
    zones: z.array(
      z.looseObject({
        zoneId: z.string(),
        zoneName: z.string().optional(),
        totalObjects: z.number(),
        byClass: z.record(z.string(), z.number()),
        trackIds: z.array(z.string()).optional(),
      }),
    ),
    stationaryObjects: z
      .array(
        z.looseObject({
          id: z.string(),
          className: z.string(),
          bbox: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
          frameWidth: z.number(),
          frameHeight: z.number(),
          firstSeenAt: z.number(),
          becameStationaryAt: z.number(),
          lastConfirmedAt: z.number(),
        }),
      )
      .optional(),
  })
  .nullable()
const HistorySchema = z.looseObject({ entries: z.array(HistoryEntrySchema) })
const RulesSchema = z.looseObject({
  rules: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      enabled: z.boolean().optional(),
      conditions: z
        .looseObject({
          devices: z.array(z.number()).optional(),
          occupancy: z
            .looseObject({
              zoneId: z.string().optional(),
              className: z.string().optional(),
              op: z.string().optional(),
              count: z.number().optional(),
              sustainSeconds: z.number().optional(),
            })
            .optional(),
        })
        .optional(),
    }),
  ),
})
const ZoneTracksSchema = z.array(
  z.looseObject({
    trackId: z.string(),
    className: z.string(),
    source: z.string().optional(),
    firstSeen: z.number(),
    lastSeen: z.number(),
  }),
)

export interface AuditOutcome {
  readonly structured: Record<string, unknown>
  readonly report: string
}

const isMovingTrack = (t: {
  trackId: string
  source?: string | undefined
  className: string
}): boolean =>
  !t.trackId.startsWith('stationary:') &&
  !t.trackId.startsWith('pa-synth-') &&
  t.source !== 'audio' &&
  t.source !== 'sensor' &&
  t.source !== 'synthetic' &&
  t.className !== 'audio' &&
  t.className !== 'switch'

function pickZone(
  zones: z.infer<typeof ZoneListSchema>,
  wanted: string | undefined,
): z.infer<typeof ZoneListSchema>[number] {
  if (wanted === undefined) {
    const only = zones[0]
    if (zones.length === 1 && only !== undefined) return only
    throw new Error(
      zones.length === 0
        ? 'this camera has no zone'
        : `name the zone: ${zones.map((z0) => `"${z0.name}" (${z0.id})`).join(', ')}`,
    )
  }
  const key = wanted.trim().toLowerCase()
  const exact = zones.filter((z0) => z0.id === wanted || z0.name.toLowerCase() === key)
  const pool = exact.length > 0 ? exact : zones.filter((z0) => z0.name.toLowerCase().includes(key))
  const first = pool[0]
  if (pool.length === 1 && first !== undefined) return first
  throw new Error(
    pool.length === 0
      ? `no zone matches "${wanted}": ${zones.map((z0) => `"${z0.name}"`).join(', ')}`
      : `"${wanted}" matches ${pool.length} zones (${pool.map((z0) => `"${z0.name}" ${z0.id}`).join(', ')}); pass the id`,
  )
}

const failed = (name: string, r: Read<unknown>): string[] => (r.ok ? [] : [`${name}: ${r.reason}`])

export async function occupancyAudit(
  hub: ReadHub,
  rawArgs: OccupancyAuditArgs,
  now: number = Date.now(),
): Promise<AuditOutcome> {
  const args = OccupancyAuditArgsSchema.parse(rawArgs)
  const tz = args.timeZone ?? defaultTimeZone()
  if (!isTimeZone(tz)) throw new Error(`unknown time zone "${tz}" (IANA name, e.g. Europe/Rome)`)
  let from = now - (args.hours ?? 24) * HOUR_MS
  let to = now
  if (args.at !== undefined) {
    const centre = parseLocalTime(args.at, tz)
    if (centre === null)
      throw new Error(`"${args.at}" is not a time: write YYYY-MM-DD HH:mm in ${tz}`)
    const half = (args.aroundMinutes ?? 60) * 60_000
    from = centre - half
    to = Math.min(centre + half, now)
  }
  const camera = await resolveCamera(hub, args.camera)
  const { deviceId } = camera
  const zones = await readParsed(hub, 'zones.listZones', { deviceId }, ZoneListSchema)
  const zone = pickZone(zones, args.zone)
  const polygon = zone.polygon ?? []

  const [snapshot, history, rules] = await Promise.all([
    attempt(() =>
      readParsed(hub, 'zoneAnalytics.getCurrentSnapshot', { deviceId }, SnapshotSchema),
    ),
    attempt(() =>
      readParsed(
        hub,
        'notificationRules.getHistory',
        { filter: { deviceId, since: from, until: to, limit: HISTORY_LIMIT } },
        HistorySchema,
      ),
    ),
    attempt(() => readParsed(hub, 'notificationRules.listRules', {}, RulesSchema)),
  ])

  const snapshotZone = snapshot.ok
    ? (snapshot.value?.zones.find((s) => s.zoneId === zone.id) ?? null)
    : null
  const notified: NotificationEdge[] = history.ok
    ? edgesFromHistory(history.value.entries, zone.id, args.className)
    : []
  const classes = [
    ...new Set(
      args.className !== undefined
        ? [args.className]
        : [...notified.map((n) => n.className), ...Object.keys(snapshotZone?.byClass ?? {})],
    ),
  ]
  const zoneRules = rules.ok
    ? rules.value.rules
        .filter(
          (r) =>
            r.conditions?.occupancy?.zoneId === zone.id &&
            (r.conditions.devices === undefined ||
              r.conditions.devices.length === 0 ||
              r.conditions.devices.includes(deviceId)) &&
            (args.className === undefined ||
              r.conditions.occupancy.className === undefined ||
              r.conditions.occupancy.className === args.className),
        )
        .map((r) => ({
          ruleId: r.id,
          name: r.name,
          enabled: r.enabled ?? null,
          op: r.conditions?.occupancy?.op ?? null,
          className: r.conditions?.occupancy?.className ?? null,
          count: r.conditions?.occupancy?.count ?? null,
          sustainSeconds: r.conditions?.occupancy?.sustainSeconds ?? null,
        }))
    : []

  const scopes = classes.length === 0 ? [null] : classes
  const seriesReads = await Promise.all(
    scopes.map(async (cls) => ({
      cls,
      read: await attempt(() =>
        readParsed(
          hub,
          'pipelineAnalytics.readLongTermSeries',
          {
            deviceId,
            series: 'occupancy',
            scope: cls === null ? zone.id : `${zone.id}${LTS_SCOPE_CLASS_SEPARATOR}${cls}`,
            from,
            to,
            limit: LTS_LIMIT,
          },
          LtsBucketsSchema,
        ),
      ),
    })),
  )
  const seriesEdges = seriesReads.flatMap((s) =>
    s.read.ok ? unexplainedSeriesEdges(edgesFromSeries(s.read.value, s.cls, 1), notified) : [],
  )

  const tracksRead = await attempt(() =>
    readParsed(
      hub,
      'pipelineAnalytics.listTracks',
      {
        deviceId,
        since: from - LOG_BEFORE_MS,
        until: to + LOG_AFTER_MS,
        limit: TRACK_LIMIT,
        projection: 'slim',
        includeStationary: false,
        zone: { kind: 'polygon', points: polygon.map((p) => ({ x: p.x, y: p.y })) },
      },
      ZoneTracksSchema,
    ),
  )
  const zoneTracks: ZoneTrack[] = tracksRead.ok
    ? tracksRead.value.filter(isMovingTrack).map((t) => ({
        trackId: t.trackId,
        className: t.className,
        firstSeen: t.firstSeen,
        lastSeen: t.lastSeen,
      }))
    : []

  // Registry history from the log; the source is resolved once.
  const logSource = await pickLogSource(hub)
  let registry: RegistryEvent[] = []
  let registryRead = false
  let registryComplete = false
  let registryReason: string | null = 'reason' in logSource ? logSource.reason : null
  if ('source' in logSource) {
    const read = await readLogEntries(hub, {
      source: logSource.source,
      deviceId,
      from: from - LOG_BEFORE_MS,
      to: to + LOG_AFTER_MS,
      text: 'stationary',
      maxPages: REGISTRY_LOG_PAGES,
    })
    if (read.ok) {
      registryRead = true
      registryComplete = read.value.complete
      registry = registryEvents(read.value.entries)
    } else registryReason = read.reason
  }

  const allFlips: OccupancyFlip[] = [...notified, ...seriesEdges].toSorted(
    (a, b) => a.atMs - b.atMs,
  )
  const considered = allFlips
    .toSorted((a, b) => b.atMs - a.atMs)
    .slice(0, args.maxFlips ?? 25)
    .toSorted((a, b) => a.atMs - b.atMs)
  const lineCap = args.logLinesPerFlip ?? 30

  const audited: AuditedFlip[] = await Promise.all(
    considered.map(async (flip): Promise<AuditedFlip> => {
      const next = allFlips.find((f) => f.atMs > flip.atMs && f.edge !== 'flicker')
      const className = flip.className
      const verdict = judgeFlip({
        flip,
        className,
        registry,
        registryRead: registryRead && registryComplete,
        tracks: zoneTracks,
        nextFlipAtMs: next?.atMs ?? null,
      })
      const near = zoneTracks.filter(
        (t) => t.firstSeen <= flip.atMs + 10_000 && t.lastSeen >= flip.atMs - 90_000,
      )
      const logs: LogExcerpt =
        lineCap === 0
          ? { read: true, source: 'not requested', lines: [], truncated: false }
          : 'reason' in logSource
            ? { read: false, reason: logSource.reason }
            : await readLogExcerpt(
                hub,
                {
                  deviceId,
                  from: flip.atMs - LOG_BEFORE_MS,
                  to: flip.atMs + LOG_AFTER_MS,
                  match: FLOW_LINE,
                  cap: lineCap,
                  timeZone: tz,
                },
                logSource.source,
              )
      return {
        at: formatLocalTime(flip.atMs, tz),
        atMs: flip.atMs,
        source: flip.source,
        edge: flip.edge,
        className,
        firedNotifications:
          flip.source === 'notification'
            ? flip.rules.map((r) => ({
                rule: r.ruleName,
                deliveries: r.deliveries,
                statuses: r.statuses,
                firedAt: formatLocalTime(flip.firedAtMs, tz),
              }))
            : [],
        occluders: near
          .filter((t) => className === null || t.className !== className)
          .map((t) => ({
            trackId: t.trackId,
            className: t.className,
            from: formatLocalTime(t.firstSeen, tz),
            to: formatLocalTime(t.lastSeen, tz),
          })),
        sameClassTracks: near
          .filter((t) => className === null || t.className === className)
          .map((t) => ({
            trackId: t.trackId,
            className: t.className,
            seconds: Math.round((t.lastSeen - t.firstSeen) / 1000),
          })),
        registryNear: registry.filter(
          (e) => e.atMs >= flip.atMs - LOG_BEFORE_MS && e.atMs <= flip.atMs + LOG_AFTER_MS,
        ),
        verdict,
        logs,
      }
    }),
  )

  const parkedNow = (snapshot.ok ? (snapshot.value?.stationaryObjects ?? []) : [])
    .filter((o) => {
      const centre = {
        x: (o.bbox.x + o.bbox.w / 2) / o.frameWidth,
        y: (o.bbox.y + o.bbox.h / 2) / o.frameHeight,
      }
      return pointInPolygon(centre, polygon)
    })
    .map((o) => ({
      entryId: o.id,
      className: o.className,
      firstSeen: formatLocalTime(o.firstSeenAt, tz),
      parkedSince: formatLocalTime(o.becameStationaryAt, tz),
      lastConfirmed: formatLocalTime(o.lastConfirmedAt, tz),
    }))

  const notAvailable = [
    'Occupancy edges that no notification rule listens to: only the 5-minute series is kept, so those flips are bucket-accurate (source "series").',
    'The registry history is read from INFO log lines of the camera; a line carries no zone, so registry events are scoped to the camera and class, not to the zone. Past entries are not exposed by any API method: only the current ones (below).',
    'What armed a departure strike (armedBy) and a strike being armed, cancelled or expired are DEBUG-level lines; the readable log source keeps what it was configured to keep.',
    'Whether a departure confirmation look was asked, answered or refused is read only from log lines; none is a record.',
    'Tracks are read with the zone as a spatial filter and a slim projection: overlap in time and space is shown, an occlusion of the parked subject is inferred, never observed.',
    ...failed('notification history', history),
    ...failed('notification rules', rules),
    ...failed('zone tracks', tracksRead),
    ...failed('live snapshot', snapshot),
    ...seriesReads.flatMap((s) => failed(`occupancy series ${s.cls ?? 'all classes'}`, s.read)),
    ...(registryReason === null ? [] : [`server logs: ${registryReason}`]),
    ...(registryRead && !registryComplete
      ? [
          'server logs: the registry lines were read in part (page cap reached); older lines of the window may be missing',
        ]
      : []),
  ]

  const structured = {
    camera: { deviceId, name: camera.name },
    zone: { id: zone.id, name: zone.name },
    window: {
      from: formatLocalTime(from, tz),
      to: formatLocalTime(to, tz),
      timeZone: tz,
      timeZoneNote: timeZoneNote(args.timeZone),
    },
    classes,
    now: {
      read: snapshot.ok,
      occupancy:
        snapshotZone === null
          ? null
          : { total: snapshotZone.totalObjects, byClass: snapshotZone.byClass },
      parkedEntriesInZone: parkedNow,
    },
    rules: rules.ok ? zoneRules : null,
    flips: {
      total: allFlips.length,
      notified: notified.length,
      seriesOnly: seriesEdges.length,
      analysed: audited.length,
      truncatedByMaxFlips: allFlips.length > audited.length,
      items: audited,
    },
    registryEvents: { read: registryRead, complete: registryComplete, count: registry.length },
    notAvailable,
  }
  const report = buildOccupancyReport({
    camera: { deviceId, name: camera.name },
    zone: { id: zone.id, name: zone.name },
    window: structured.window,
    rules: rules.ok ? zoneRules : null,
    nowOccupancy: structured.now.occupancy,
    parkedNow,
    totalFlips: allFlips.length,
    flips: audited,
    notAvailable,
  })
  return { structured, report }
}
