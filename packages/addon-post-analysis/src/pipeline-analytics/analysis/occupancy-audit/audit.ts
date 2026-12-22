/**
 * `getOccupancyAudit`: why did zone occupancy for a camera and zone flip, and was it real?
 *
 * Over a window it reads the zone and its live reading (which also lists the parked-object
 * registry's CURRENT entries), the committed occupancy edges and the notifications they
 * fired, the rules that listen to the zone, the 5-minute occupancy series for edges no rule
 * heard, and the tracks that crossed the zone. What none of these expose is listed under
 * `notAvailable`, never filled in. The tool reports; it proposes no change.
 */
import type {
  CameraOccupancySnapshot,
  LtsBucket,
  NcHistoryFilter,
  NcRule,
  OccupancyAuditInput,
  OccupancyAuditResult,
  Track,
  TrackZoneFilter,
  Zone,
} from '@dominevo/types'
import { attempt, type CameraCandidate, type Read, resolveCamera } from '../read.js'
import {
  defaultTimeZone,
  formatLocalTime,
  isTimeZone,
  parseLocalTime,
  timeZoneNote,
} from '../time.js'
import {
  edgesFromHistory,
  edgesFromSeries,
  type HistoryEntry,
  type NotificationEdge,
  type OccupancyFlip,
  unexplainedSeriesEdges,
} from './edges.js'
import { pointInPolygon } from './geometry.js'
import { judgeFlip, type RegistryEvent, type ZoneTrack } from './verdict.js'

const HOUR_MS = 3_600_000
const HISTORY_LIMIT = 500
const TRACK_LIMIT = 500
const LTS_SCOPE_CLASS_SEPARATOR = '|'
const LTS_LIMIT = 2000
/** Tracks within this long before the window and after it still reach the flips at its edges. */
const TRACK_BEFORE_MS = 120_000
const TRACK_AFTER_MS = 30_000
const NEAR_BEFORE_MS = 90_000
const NEAR_AFTER_MS = 10_000

/** The slice of a rule the audit reads. */
interface RuleSlice {
  readonly id: NcRule['id']
  readonly name: NcRule['name']
  readonly enabled?: NcRule['enabled']
  readonly conditions?: {
    readonly devices?: readonly number[] | undefined
    readonly occupancy?: Partial<NonNullable<NcRule['conditions']['occupancy']>> | undefined
  }
}
type SnapshotSlice = Pick<CameraOccupancySnapshot, 'zones' | 'stationaryObjects'>
type TrackSlice = Pick<Track, 'trackId' | 'className' | 'source' | 'firstSeen' | 'lastSeen'>
type SeriesSlice = readonly Pick<LtsBucket, 'bucketStart' | 'samples' | 'min' | 'max'>[]

/** The reads the audit needs; the addon wires its own stores and `ctx.api` into them. */
export interface OccupancyAuditPorts {
  readonly searchCameras: (text: string) => Promise<readonly CameraCandidate[]>
  readonly listZones: (
    deviceId: number,
  ) => Promise<readonly Pick<Zone, 'id' | 'name' | 'polygon'>[]>
  readonly getSnapshot: (deviceId: number) => Promise<SnapshotSlice | null>
  readonly getHistory: (
    filter: NcHistoryFilter,
  ) => Promise<{ readonly entries: readonly HistoryEntry[] }>
  readonly listRules: () => Promise<{ readonly rules: readonly RuleSlice[] }>
  readonly readSeries: (input: {
    deviceId: number
    scope: string
    from: number
    to: number
    limit: number
  }) => Promise<SeriesSlice>
  readonly listZoneTracks: (input: {
    deviceId: number
    since: number
    until: number
    limit: number
    zone: TrackZoneFilter
  }) => Promise<readonly TrackSlice[]>
  /** The registry's past, from the parked-registry event ledger (D1210). A reason when it cannot be read. */
  readonly registryEvents: (input: { deviceId: number; from: number; to: number }) => Promise<
    Read<{
      readonly events: readonly RegistryEvent[]
      readonly complete: boolean
      /** Why `complete` is false, one sentence each. */
      readonly incompleteReasons: readonly string[]
    }>
  >
}

const isMovingTrack = (t: Pick<TrackSlice, 'trackId' | 'className' | 'source'>): boolean =>
  !t.trackId.startsWith('stationary:') &&
  !t.trackId.startsWith('pa-synth-') &&
  t.source !== 'audio' &&
  t.source !== 'sensor' &&
  t.className !== 'audio' &&
  t.className !== 'switch'

type ZoneSlice = Pick<Zone, 'id' | 'name' | 'polygon'>

function pickZone(zones: readonly ZoneSlice[], wanted: string | undefined): ZoneSlice {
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
  ports: OccupancyAuditPorts,
  input: OccupancyAuditInput,
  now: number = Date.now(),
): Promise<OccupancyAuditResult> {
  const tz = input.timeZone ?? defaultTimeZone()
  if (!isTimeZone(tz)) throw new Error(`unknown time zone "${tz}" (IANA name, e.g. Europe/Rome)`)
  let from = now - (input.hours ?? 24) * HOUR_MS
  let to = now
  if (input.at !== undefined) {
    const centre = parseLocalTime(input.at, tz)
    if (centre === null)
      throw new Error(`"${input.at}" is not a time: write YYYY-MM-DD HH:mm in ${tz}`)
    const half = (input.aroundMinutes ?? 60) * 60_000
    from = centre - half
    to = Math.min(centre + half, now)
  }
  const camera = await resolveCamera(ports.searchCameras, input.camera)
  const { deviceId } = camera
  const zone = pickZone(await ports.listZones(deviceId), input.zone)
  const polygon = zone.polygon

  const [snapshot, history, rules] = await Promise.all([
    attempt(() => ports.getSnapshot(deviceId)),
    attempt(() => ports.getHistory({ deviceId, since: from, until: to, limit: HISTORY_LIMIT })),
    attempt(() => ports.listRules()),
  ])

  const snapshotZone = snapshot.ok
    ? (snapshot.value?.zones.find((s) => s.zoneId === zone.id) ?? null)
    : null
  const notified: NotificationEdge[] = history.ok
    ? edgesFromHistory(history.value.entries, zone.id, input.className)
    : []
  const classes = [
    ...new Set(
      input.className !== undefined
        ? [input.className]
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
            (input.className === undefined ||
              r.conditions.occupancy.className === undefined ||
              r.conditions.occupancy.className === input.className),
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
    : null

  const scopes = classes.length === 0 ? [null] : classes
  const seriesReads = await Promise.all(
    scopes.map(async (cls) => ({
      cls,
      read: await attempt(() =>
        ports.readSeries({
          deviceId,
          scope: cls === null ? zone.id : `${zone.id}${LTS_SCOPE_CLASS_SEPARATOR}${cls}`,
          from,
          to,
          limit: LTS_LIMIT,
        }),
      ),
    })),
  )
  const seriesEdges = seriesReads.flatMap((s) =>
    s.read.ok ? unexplainedSeriesEdges(edgesFromSeries(s.read.value, s.cls, 1), notified) : [],
  )

  const tracksRead = await attempt(() =>
    ports.listZoneTracks({
      deviceId,
      since: from - TRACK_BEFORE_MS,
      until: to + TRACK_AFTER_MS,
      limit: TRACK_LIMIT,
      zone: { kind: 'polygon', points: polygon.map((p) => ({ x: p.x, y: p.y })) },
    }),
  )
  const zoneTracks: ZoneTrack[] = tracksRead.ok
    ? tracksRead.value.filter(isMovingTrack).map((t) => ({
        trackId: t.trackId,
        className: t.className,
        firstSeen: t.firstSeen,
        lastSeen: t.lastSeen,
      }))
    : []
  const tracksTruncated = tracksRead.ok && tracksRead.value.length >= TRACK_LIMIT

  const registryAttempt = await attempt(() =>
    ports.registryEvents({ deviceId, from: from - TRACK_BEFORE_MS, to: to + TRACK_AFTER_MS }),
  )
  const registryRead = registryAttempt.ok ? registryAttempt.value : registryAttempt
  const registryOutcome = registryRead.ok ? registryRead.value : null
  const registry: readonly RegistryEvent[] = registryOutcome?.events ?? []
  const registryComplete = registryOutcome?.complete ?? false
  const registryReasons = registryOutcome?.incompleteReasons ?? []

  const allFlips: OccupancyFlip[] = [...notified, ...seriesEdges].toSorted(
    (a, b) => a.atMs - b.atMs,
  )
  const considered = allFlips
    .toSorted((a, b) => b.atMs - a.atMs)
    .slice(0, input.maxFlips ?? 25)
    .toSorted((a, b) => a.atMs - b.atMs)

  const items = considered.map((flip): OccupancyAuditResult['flips']['items'][number] => {
    const next = allFlips.find((f) => f.atMs > flip.atMs && f.edge !== 'flicker')
    const { className } = flip
    const verdict = judgeFlip({
      flip,
      className,
      registry,
      registryRead: registryOutcome !== null && registryComplete,
      tracksRead: tracksRead.ok && !tracksTruncated,
      tracks: zoneTracks,
      nextFlipAtMs: next?.atMs ?? null,
    })
    const near = zoneTracks.filter(
      (t) => t.firstSeen <= flip.atMs + NEAR_AFTER_MS && t.lastSeen >= flip.atMs - NEAR_BEFORE_MS,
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
              statuses: [...r.statuses],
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
        (e) => e.atMs >= flip.atMs - TRACK_BEFORE_MS && e.atMs <= flip.atMs + TRACK_AFTER_MS,
      ),
      verdict: { ...verdict, evidence: [...verdict.evidence], missing: [...verdict.missing] },
    }
  })

  const parkedNow = (snapshot.ok ? (snapshot.value?.stationaryObjects ?? []) : [])
    .filter((o) =>
      pointInPolygon(
        {
          x: (o.bbox.x + o.bbox.w / 2) / o.frameWidth,
          y: (o.bbox.y + o.bbox.h / 2) / o.frameHeight,
        },
        polygon,
      ),
    )
    .map((o) => ({
      entryId: o.id,
      className: o.className,
      firstSeen: formatLocalTime(o.firstSeenAt, tz),
      parkedSince: formatLocalTime(o.becameStationaryAt, tz),
      lastConfirmed: formatLocalTime(o.lastConfirmedAt, tz),
    }))

  const unreadable = [
    ...failed('notification history', history),
    ...failed('notification rules', rules),
    ...failed('zone tracks', tracksRead),
    ...failed('live snapshot', snapshot),
    ...seriesReads.flatMap((s) => failed(`occupancy series ${s.cls ?? 'all classes'}`, s.read)),
    ...failed('registry history', registryRead),
  ]
  const notAvailable = [
    'Occupancy edges that no notification rule listens to: only the 5-minute series is kept, so those flips are bucket-accurate (source "series").',
    'The registry history is read from the parked-registry event ledger; a row carries no zone, so registry events are scoped to the camera and class, not to the zone. A window the ledger cannot vouch for (it began later, the runner restarted or dropped appends inside it, or old rows were trimmed) reports registryEvents.complete=false with registryEvents.incompleteReasons: that part is "not recorded", not "no events".',
    'A strike being armed and a confirmation look are recorded at most once per entry per minute, so their absence near an edge may mean a repeat was coalesced, never that the strike or the look did not happen.',
    'Tracks are read with the zone as a spatial filter and a slim projection: overlap in time and space is shown, an occlusion of the parked subject is inferred, never observed.',
    ...(registryOutcome !== null && !registryComplete
      ? [
          `registry history: read in part, so events of that part may be missing (${registryReasons.join('; ')})`,
        ]
      : []),
    ...(tracksTruncated
      ? [
          `zone tracks: the read hit its cap of ${TRACK_LIMIT}; occluders of older flips may be missing`,
        ]
      : []),
  ]

  return {
    camera: { deviceId, name: camera.name },
    zone: { id: zone.id, name: zone.name },
    window: {
      from: formatLocalTime(from, tz),
      to: formatLocalTime(to, tz),
      fromMs: from,
      toMs: to,
      timeZone: tz,
      timeZoneNote: timeZoneNote(input.timeZone),
    },
    classes,
    unreadable,
    now: {
      read: snapshot.ok,
      occupancy:
        snapshotZone === null
          ? null
          : { total: snapshotZone.totalObjects, byClass: { ...snapshotZone.byClass } },
      parkedEntriesInZone: parkedNow,
    },
    rules: zoneRules,
    flips: {
      total: allFlips.length,
      notified: notified.length,
      seriesOnly: seriesEdges.length,
      analysed: items.length,
      truncatedByMaxFlips: allFlips.length > items.length,
      items,
    },
    registryEvents: {
      read: registryOutcome !== null,
      complete: registryComplete,
      incompleteReasons: [...registryReasons],
      count: registry.length,
    },
    logs: {
      notAvailable:
        'Server log lines are not served here: read the hub_logs tool for this deviceId around each flip time (atMs).',
    },
    notAvailable,
  }
}
