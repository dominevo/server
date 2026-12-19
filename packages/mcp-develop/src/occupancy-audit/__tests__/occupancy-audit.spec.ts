/**
 * `occupancy_audit` (planning#1376): flips from the notification outbox and the
 * 5-minute series, registry events from the log lines, a verdict per flip, and
 * an explicit list of what the hub API does not expose. The fake hub answers
 * only the read paths the tool may use.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ReadHub } from '../../analysis/read-hub.js'
import {
  BUCKET_MS,
  edgesFromHistory,
  edgesFromSeries,
  type HistoryEntry,
  unexplainedSeriesEdges,
} from '../edges.js'
import { occupancyAudit } from '../occupancy-audit.js'
import { registryEvents } from '../registry.js'
import { judgeFlip } from '../verdict.js'

const NOW = 1_800_000_000_000
const MIN = 60_000
const CAM = 7
const ZONE = 'zone-a'
const OTHER_ZONE = 'zone-b'
const TZ = 'Europe/Rome'

const T_FREE_1 = NOW - 300 * MIN
const T_OCC = NOW - 295 * MIN
const T_FREE_2 = NOW - 200 * MIN

const ALLOWED = new Set([
  'deviceManager.search',
  'zones.listZones',
  'zoneAnalytics.getCurrentSnapshot',
  'notificationRules.getHistory',
  'notificationRules.listRules',
  'pipelineAnalytics.readLongTermSeries',
  'pipelineAnalytics.listTracks',
  'logs.sources',
  'logs.query',
])

function historyEntry(
  n: number,
  rule: string,
  zone: string,
  edge: 'occ' | 'free',
  at: number,
): HistoryEntry {
  return {
    id: `h${n}`,
    ruleId: rule,
    ruleName: `Rule ${rule}`,
    deviceId: CAM,
    recordKind: 'device-event',
    recordId: `occ:${CAM}:${zone}:vehicle:t1:${edge}:${at}`,
    status: 'sent',
    createdAt: at + 29_000,
  }
}

const HISTORY: HistoryEntry[] = [
  historyEntry(1, 'r1', ZONE, 'free', T_FREE_1),
  historyEntry(2, 'r1', ZONE, 'free', T_FREE_1), // a second target of the same delivery
  historyEntry(3, 'r1', ZONE, 'occ', T_OCC),
  historyEntry(4, 'r1', ZONE, 'free', T_FREE_2),
  historyEntry(5, 'r1', OTHER_ZONE, 'free', NOW - 100 * MIN),
]

const SERIES_EDGE_AT = NOW - 120 * MIN
const buckets = [
  { bucketStart: SERIES_EDGE_AT - BUCKET_MS, samples: 10, min: 1, max: 1 },
  { bucketStart: SERIES_EDGE_AT, samples: 10, min: 0, max: 0 },
  // the notified free edge T_FREE_1 must not be repeated as a series flip
  { bucketStart: T_FREE_1 - BUCKET_MS, samples: 10, min: 1, max: 1 },
  { bucketStart: T_FREE_1, samples: 10, min: 0, max: 0 },
]

function logEntry(at: number, message: string, meta: Record<string, unknown> = {}) {
  return {
    timestamp: new Date(at).toISOString(),
    level: 'info',
    message,
    tags: { deviceId: String(CAM), addonId: 'pipeline-orchestrator', nodeId: 'hub' },
    meta,
  }
}

const LOGS = [
  logEntry(T_FREE_1 - 5000, 'stationary entry retired', {
    cause: 'sustained-absence',
    absentReads: 7,
    strikeAgeMs: 3156,
    entryId: 'e1',
    className: 'vehicle',
  }),
  logEntry(T_OCC - 20_000, 'stationary entry born from repeated evidence', {
    entryId: 'e2',
    className: 'vehicle',
  }),
  logEntry(T_FREE_2 - 4000, 'stationary entry retired', {
    cause: 'unconfirmed-ttl',
    entryId: 'e2',
    className: 'vehicle',
  }),
]

const TRACKS = [
  // an other-class track crossing the zone around the first free edge
  {
    trackId: 'trk-person',
    className: 'person',
    source: 'video',
    firstSeen: T_FREE_1 - 40_000,
    lastSeen: T_FREE_1 + 5000,
  },
  // synthetic rows are not tracks of the zone
  {
    trackId: 'pa-synth-1',
    className: 'audio',
    source: 'audio',
    firstSeen: T_FREE_1 - 40_000,
    lastSeen: T_FREE_1,
  },
]

interface FakeOptions {
  noLogs?: boolean
  noHistory?: boolean
}

function fakeHub(opts: FakeOptions = {}): ReadHub & { calls: { path: string; input: unknown }[] } {
  const calls: { path: string; input: unknown }[] = []
  return {
    calls,
    async query(path, input) {
      calls.push({ path, input })
      if (!ALLOWED.has(path)) throw new Error(`unexpected query ${path}`)
      switch (path) {
        case 'deviceManager.search':
          return { items: [{ id: CAM, name: 'Yard', type: 'camera' }] }
        case 'zones.listZones':
          return [
            {
              id: ZONE,
              name: 'Bay',
              polygon: [
                { x: 0, y: 0 },
                { x: 0.5, y: 0 },
                { x: 0.5, y: 0.5 },
                { x: 0, y: 0.5 },
              ],
            },
            {
              id: OTHER_ZONE,
              name: 'Lane',
              polygon: [
                { x: 0.5, y: 0.5 },
                { x: 1, y: 0.5 },
                { x: 1, y: 1 },
              ],
            },
          ]
        case 'zoneAnalytics.getCurrentSnapshot':
          return {
            ts: NOW,
            zones: [{ zoneId: ZONE, zoneName: 'Bay', totalObjects: 1, byClass: { vehicle: 1 } }],
            stationaryObjects: [
              {
                id: 'e3',
                className: 'vehicle',
                bbox: { x: 100, y: 100, w: 200, h: 100 },
                frameWidth: 1000,
                frameHeight: 1000,
                firstSeenAt: NOW - 50 * MIN,
                becameStationaryAt: NOW - 40 * MIN,
                lastConfirmedAt: NOW - MIN,
              },
              {
                id: 'e4',
                className: 'vehicle',
                bbox: { x: 800, y: 800, w: 100, h: 100 },
                frameWidth: 1000,
                frameHeight: 1000,
                firstSeenAt: NOW - 50 * MIN,
                becameStationaryAt: NOW - 40 * MIN,
                lastConfirmedAt: NOW - MIN,
              },
            ],
          }
        case 'notificationRules.getHistory':
          return { entries: opts.noHistory ? [] : HISTORY }
        case 'notificationRules.listRules':
          return {
            rules: [
              {
                id: 'r1',
                name: 'Rule r1',
                enabled: true,
                conditions: {
                  occupancy: {
                    zoneId: ZONE,
                    className: 'vehicle',
                    op: 'gte',
                    count: 1,
                    sustainSeconds: 29,
                  },
                },
              },
              {
                id: 'r9',
                name: 'Other zone',
                enabled: true,
                conditions: { occupancy: { zoneId: OTHER_ZONE } },
              },
            ],
          }
        case 'pipelineAnalytics.readLongTermSeries':
          return buckets
        case 'pipelineAnalytics.listTracks':
          return TRACKS
        case 'logs.sources':
          return opts.noLogs
            ? [{ addonId: 'file-logs', readable: false, reason: 'not readable' }]
            : [{ addonId: 'file-logs', readable: true, isDefault: true }]
        case 'logs.query':
          return { entries: LOGS, nextBefore: null, done: true }
        default:
          throw new Error(`unhandled ${path}`)
      }
    },
  }
}

describe('edgesFromHistory', () => {
  it('collapses duplicate deliveries of one edge and keeps only the asked zone', () => {
    const edges = edgesFromHistory(HISTORY, ZONE, undefined)
    expect(edges.map((e) => [e.edge, e.atMs])).toEqual([
      ['free', T_FREE_1],
      ['occupied', T_OCC],
      ['free', T_FREE_2],
    ])
    expect(edges[0]?.rules).toEqual([
      { ruleId: 'r1', ruleName: 'Rule r1', deliveries: 2, statuses: ['sent'] },
    ])
  })
})

describe('series edges', () => {
  it('a state change between contiguous buckets is an edge, a gap is not', () => {
    const edges = edgesFromSeries(
      [
        { bucketStart: 0, samples: 5, min: 1, max: 1 },
        { bucketStart: BUCKET_MS, samples: 5, min: 0, max: 0 },
        { bucketStart: 10 * BUCKET_MS, samples: 5, min: 1, max: 1 },
      ],
      'vehicle',
      1,
    )
    expect(edges).toEqual([
      { source: 'series', atMs: BUCKET_MS, edge: 'free', className: 'vehicle' },
    ])
  })

  it('drops the series edge a notification edge already explains', () => {
    const series = edgesFromSeries(buckets, 'vehicle', 1)
    expect(series).toHaveLength(2)
    const notified = edgesFromHistory(HISTORY, ZONE, undefined)
    expect(unexplainedSeriesEdges(series, notified).map((s) => s.atMs)).toEqual([SERIES_EDGE_AT])
  })
})

describe('registryEvents', () => {
  it('reads the retirement cause and its facts from the line, scoped to class not zone', () => {
    const events = registryEvents(
      LOGS.map((l) => ({
        atMs: Date.parse(l.timestamp),
        level: l.level,
        message: l.message,
        tags: l.tags,
        meta: l.meta,
      })),
    )
    expect(events.map((e) => e.kind)).toEqual(['retired', 'promoted', 'retired'])
    expect(events[0]).toMatchObject({
      cause: 'sustained-absence',
      absentReads: 7,
      strikeAgeMs: 3156,
      entryId: 'e1',
    })
  })
})

describe('judgeFlip', () => {
  const free = edgesFromHistory(HISTORY, ZONE, undefined)[0]
  if (free === undefined) throw new Error('fixture')
  const events = registryEvents(
    LOGS.map((l) => ({
      atMs: Date.parse(l.timestamp),
      level: l.level,
      message: l.message,
      tags: l.tags,
      meta: l.meta,
    })),
  )
  const person = {
    trackId: 'trk-person',
    className: 'person',
    firstSeen: T_FREE_1 - 40_000,
    lastSeen: T_FREE_1 + 5000,
  }
  const base = {
    flip: free,
    className: 'vehicle',
    registry: events,
    registryRead: true,
    nextFlipAtMs: T_OCC,
  }

  it('names an occlusion when an absence retirement coincides with an other-class track', () => {
    expect(judgeFlip({ ...base, tracks: [person] }).verdict).toBe('occlusion')
  })

  it('without the other-class track the same facts are not an occlusion (the evidence decides)', () => {
    const v = judgeFlip({ ...base, tracks: [] })
    expect(v.verdict).not.toBe('occlusion')
    expect(v.verdict).toBe('registry-churn') // the zone was announced occupied again within minutes
  })

  it('says undetermined, and what is missing, when nothing was read', () => {
    const v = judgeFlip({ ...base, registry: [], registryRead: false, tracks: [] })
    expect(v.verdict).toBe('undetermined')
    expect(v.missing.join(' ')).toContain('registry log lines')
  })
})

const FlipItem = z.looseObject({
  atMs: z.number(),
  source: z.string(),
  edge: z.string(),
  verdict: z.looseObject({ verdict: z.string(), missing: z.array(z.string()) }),
  firedNotifications: z.array(z.looseObject({ deliveries: z.number() })),
  occluders: z.array(z.looseObject({ className: z.string() })),
})
const Structured = z.looseObject({
  flips: z.looseObject({ items: z.array(FlipItem), notified: z.number(), seriesOnly: z.number() }),
  now: z.looseObject({ parkedEntriesInZone: z.array(z.looseObject({ entryId: z.string() })) }),
  rules: z.array(z.looseObject({ ruleId: z.string() })).nullable(),
  notAvailable: z.array(z.string()),
})

describe('occupancy_audit', () => {
  it('reports each flip with notifications, occluder and verdict, and the series-only flip apart', async () => {
    const { structured } = await occupancyAudit(
      fakeHub(),
      { camera: CAM, zone: 'Bay', timeZone: TZ, hours: 24 },
      NOW,
    )
    const { flips } = Structured.parse(structured)
    expect(flips.notified).toBe(3)
    expect(flips.seriesOnly).toBe(1)
    const byAt = (at: number) => flips.items.find((f) => f.atMs === at)
    expect(byAt(T_FREE_1)).toMatchObject({
      source: 'notification',
      edge: 'free',
      verdict: { verdict: 'occlusion' },
    })
    expect(byAt(T_FREE_1)?.firedNotifications[0]?.deliveries).toBe(2)
    expect(byAt(T_FREE_1)?.occluders.map((o) => o.className)).toEqual(['person'])
    expect(byAt(T_OCC)).toMatchObject({ verdict: { verdict: 'registry-promotion' } })
    expect(byAt(T_FREE_2)).toMatchObject({ verdict: { verdict: 'registry-churn' } })
    expect(byAt(SERIES_EDGE_AT)).toMatchObject({ source: 'series', firedNotifications: [] })
  })

  it('counts only the parked entries inside the zone polygon and lists the rules of the zone', async () => {
    const { structured } = await occupancyAudit(
      fakeHub(),
      { camera: 'Yard', zone: ZONE, timeZone: TZ },
      NOW,
    )
    const parsed = Structured.parse(structured)
    expect(parsed.now.parkedEntriesInZone.map((p) => p.entryId)).toEqual(['e3'])
    expect(parsed.rules?.map((r) => r.ruleId)).toEqual(['r1'])
  })

  it('writes an issue-ready report: timeline, verdicts, ordered log lines, the not-available list, no fix', async () => {
    const { report } = await occupancyAudit(
      fakeHub(),
      { camera: CAM, zone: 'Bay', timeZone: TZ },
      NOW,
    )
    expect(report).toContain('## Occupancy audit')
    expect(report).toContain('### Timeline')
    expect(report).toContain('occlusion')
    expect(report).toContain('stationary entry retired')
    expect(report).toContain('pipeline-orchestrator')
    expect(report).toContain('not available from the hub API')
    expect(report).not.toMatch(/\b(should|recommend|fix by)\b/i)
  })

  it('says the logs are not available, and the verdicts carry it, instead of showing an empty excerpt', async () => {
    const { structured, report } = await occupancyAudit(
      fakeHub({ noLogs: true }),
      { camera: CAM, zone: 'Bay', timeZone: TZ },
      NOW,
    )
    expect(report).toContain('Server logs not available from the hub API')
    const parsed = Structured.parse(structured)
    expect(parsed.notAvailable.join(' ')).toContain('server logs:')
    const first = parsed.flips.items.find((f) => f.atMs === T_FREE_1)
    expect(first?.verdict.verdict).not.toBe('occlusion')
    expect(first?.verdict.missing.join(' ')).toContain('registry log lines')
  })

  it('refuses an unknown or ambiguous zone with the candidates, and uses read paths only', async () => {
    const hub = fakeHub()
    await expect(occupancyAudit(hub, { camera: CAM, zone: 'nothing' }, NOW)).rejects.toThrow(
      /"Bay".*"Lane"/,
    )
    await expect(occupancyAudit(hub, { camera: CAM }, NOW)).rejects.toThrow(/name the zone/)
    await occupancyAudit(hub, { camera: CAM, zone: 'Bay' }, NOW)
    expect(hub.calls.every((c) => ALLOWED.has(c.path))).toBe(true)
  })
})
