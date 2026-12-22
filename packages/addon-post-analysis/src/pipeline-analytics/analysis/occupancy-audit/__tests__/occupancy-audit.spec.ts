/**
 * `getOccupancyAudit` (planning#1392): flips from the notification outbox and the 5-minute
 * series, registry events from a port, a verdict per flip, and an explicit list of what the
 * hub cannot expose. The fake ports answer only the reads the audit may use.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { makeAnalyticsRecords } from '../../../__tests__/fake-records.js'
import { makeLogRecorder } from '../../../__tests__/test-helpers.js'
import { buildParkedRegistryEvent } from '../../../pipeline/stationary/registry-event-recorder.js'
import { wireParkedRegistryEventLedger } from '../../../store/event-ledger-wiring.js'
import { ParkedRegistryEventStore } from '../../../store/parked-registry-event-store.js'
import { REGISTRY_EVENT_READ_LIMIT, toAuditRegistryEvent } from '../registry-events.js'
import {
  BUCKET_MS,
  edgesFromHistory,
  edgesFromSeries,
  type HistoryEntry,
  unexplainedSeriesEdges,
} from '../edges.js'
import { type OccupancyAuditPorts, occupancyAudit } from '../audit.js'
import { judgeFlip, type RegistryEvent } from '../verdict.js'

const NOW = 1_800_000_000_000
const MIN = 60_000
const CAM = 7
const ZONE = 'zone-a'
const OTHER_ZONE = 'zone-b'
const TZ = 'Europe/Rome'

const T_FREE_1 = NOW - 300 * MIN
const T_OCC = NOW - 295 * MIN
const T_FREE_2 = NOW - 200 * MIN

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

const EMPTY_EVENT = {
  reason: null,
  absentReads: null,
  strikeAgeMs: null,
  parkedForMs: null,
  armedBy: null,
  look: null,
  className: 'vehicle',
  cause: null,
} as const

const REGISTRY: RegistryEvent[] = [
  {
    ...EMPTY_EVENT,
    kind: 'retired',
    atMs: T_FREE_1 - 5000,
    entryId: 'e1',
    cause: 'sustained-absence',
    absentReads: 7,
    strikeAgeMs: 3156,
    message: 'stationary entry retired',
  },
  {
    ...EMPTY_EVENT,
    kind: 'promoted',
    atMs: T_OCC - 20_000,
    entryId: 'e2',
    message: 'stationary entry born from repeated evidence',
  },
  {
    ...EMPTY_EVENT,
    kind: 'retired',
    atMs: T_FREE_2 - 4000,
    entryId: 'e2',
    cause: 'unconfirmed-ttl',
    message: 'stationary entry retired',
  },
]

/**
 * The registry events of the fixture, written into a REAL ledger (the in-memory
 * records engine, which refuses an unindexed filter as the database does) and
 * read back through the same window read the addon's port uses.
 */
let registryLedger: ParkedRegistryEventStore

async function openRegistryLedger(): Promise<ParkedRegistryEventStore> {
  const world = await makeAnalyticsRecords()
  const store = new ParkedRegistryEventStore({
    logger: makeLogRecorder().logger,
    ledger: wireParkedRegistryEventLedger({ records: world.records }),
  })
  // The ledger had begun two days before the audited window.
  await store.append(
    buildParkedRegistryEvent({ kind: 'departure-strikes', at: NOW - 48 * 60 * MIN, deviceId: 99 }),
  )
  for (const e of REGISTRY) {
    await store.append(
      buildParkedRegistryEvent({
        kind: e.kind,
        at: e.atMs,
        deviceId: CAM,
        entryId: e.entryId,
        className: e.className,
        cause: e.cause,
        reason: e.reason,
        absentReads: e.absentReads,
        strikeAgeMs: e.strikeAgeMs,
        parkedForMs: e.parkedForMs,
        armedBy: e.armedBy,
      }),
    )
  }
  return store
}

beforeEach(async () => {
  registryLedger = await openRegistryLedger()
})

const TRACKS = [
  // an other-class track crossing the zone around the first free edge
  {
    trackId: 'trk-person',
    className: 'person',
    source: 'pipeline' as const,
    firstSeen: T_FREE_1 - 40_000,
    lastSeen: T_FREE_1 + 5000,
  },
  // synthetic rows are not tracks of the zone
  {
    trackId: 'pa-synth-1',
    className: 'audio',
    source: 'audio' as const,
    firstSeen: T_FREE_1 - 40_000,
    lastSeen: T_FREE_1,
  },
]

const SQUARE = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0 },
  { x: 0.5, y: 0.5 },
  { x: 0, y: 0.5 },
]

interface FakeOptions {
  noRegistry?: boolean
  failTracks?: boolean
  failHistory?: boolean
}

function fakePorts(opts: FakeOptions = {}): OccupancyAuditPorts & { calls: string[] } {
  const calls: string[] = []
  const note = <T>(name: string, value: T): T => {
    calls.push(name)
    return value
  }
  return {
    calls,
    searchCameras: async () => note('search', [{ id: CAM, name: 'Yard' }]),
    listZones: async () =>
      note('zones', [
        { id: ZONE, name: 'Bay', polygon: SQUARE },
        {
          id: OTHER_ZONE,
          name: 'Lane',
          polygon: [
            { x: 0.5, y: 0.5 },
            { x: 1, y: 0.5 },
            { x: 1, y: 1 },
          ],
        },
      ]),
    getSnapshot: async () =>
      note('snapshot', {
        zones: [
          {
            zoneId: ZONE,
            zoneName: 'Bay',
            totalObjects: 1,
            byClass: { vehicle: 1 },
            trackIds: [],
            total: 1,
            byClassConfidence: {},
          },
        ],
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
      }),
    getHistory: async () => {
      note('history', null)
      if (opts.failHistory) throw new Error('outbox offline')
      return { entries: HISTORY }
    },
    listRules: async () =>
      note('rules', {
        rules: [
          {
            id: 'r1',
            name: 'Rule r1',
            enabled: true,
            conditions: {
              occupancy: {
                zoneId: ZONE,
                className: 'vehicle',
                op: 'became-occupied',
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
      }),
    readSeries: async () => note('series', buckets),
    listZoneTracks: async () => {
      note('tracks', null)
      if (opts.failTracks) throw new Error('track store busy')
      return TRACKS
    },
    registryEvents: async (i) => {
      if (opts.noRegistry)
        return note('registry', { ok: false as const, reason: 'logs unreachable' })
      const window = await registryLedger.window({ ...i, limit: REGISTRY_EVENT_READ_LIMIT })
      return note('registry', {
        ok: true as const,
        value: { events: window.events.map(toAuditRegistryEvent), complete: window.complete },
      })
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

describe('judgeFlip', () => {
  const free = edgesFromHistory(HISTORY, ZONE, undefined)[0]
  if (free === undefined) throw new Error('fixture')
  const person = {
    trackId: 'trk-person',
    className: 'person',
    firstSeen: T_FREE_1 - 40_000,
    lastSeen: T_FREE_1 + 5000,
  }
  const base = {
    flip: free,
    className: 'vehicle',
    registry: REGISTRY,
    registryRead: true,
    tracksRead: true,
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
    expect(v.missing.join(' ')).toContain('registry events')
  })

  it('an unread track list is named as missing, never read as "no occluder"', () => {
    const v = judgeFlip({ ...base, nextFlipAtMs: null, tracksRead: false, tracks: [] })
    expect(v.missing.join(' ')).toContain('tracks of the zone')
    expect(v.evidence.join(' ')).toContain('an occluder cannot be ruled out')
    expect(v.evidence.join(' ')).not.toContain('no other-class track overlapped')
  })
})

describe('getOccupancyAudit', () => {
  it('reports each flip with notifications, occluder and verdict, and the series-only flip apart', async () => {
    const result = await occupancyAudit(
      fakePorts(),
      { camera: CAM, zone: 'Bay', timeZone: TZ, hours: 24 },
      NOW,
    )
    const { flips } = result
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
    expect(result.unreadable).toEqual([])
  })

  it('reads the registry through the ledger and says the window is complete when the ledger began before it', async () => {
    const result = await occupancyAudit(
      fakePorts(),
      { camera: CAM, zone: 'Bay', timeZone: TZ, hours: 24 },
      NOW,
    )
    expect(result.registryEvents).toEqual({ read: true, complete: true, count: REGISTRY.length })
  })

  it('a window that predates the ledger is NOT recorded: incomplete, and no verdict reads the silence as "no events"', async () => {
    const world = await makeAnalyticsRecords()
    registryLedger = new ParkedRegistryEventStore({
      logger: makeLogRecorder().logger,
      ledger: wireParkedRegistryEventLedger({ records: world.records }),
    })
    // The ledger's first row is only minutes before the first flip: it did not cover the window.
    await registryLedger.append(
      buildParkedRegistryEvent({
        kind: 'retired',
        at: T_FREE_1 - 5000,
        deviceId: CAM,
        entryId: 'e1',
        className: 'vehicle',
        cause: 'sustained-absence',
      }),
    )
    const result = await occupancyAudit(
      fakePorts(),
      { camera: CAM, zone: 'Bay', timeZone: TZ, hours: 24 },
      NOW,
    )
    expect(result.registryEvents).toMatchObject({ read: true, complete: false })
    for (const f of result.flips.items) {
      expect(f.verdict.missing.join(' ')).toContain('registry events')
    }
  })

  it('counts only the parked entries inside the zone polygon and lists the rules of the zone', async () => {
    const result = await occupancyAudit(
      fakePorts(),
      { camera: 'Yard', zone: ZONE, timeZone: TZ },
      NOW,
    )
    expect(result.now.parkedEntriesInZone.map((p) => p.entryId)).toEqual(['e3'])
    expect(result.rules?.map((r) => r.ruleId)).toEqual(['r1'])
  })

  it('says the registry history is not available, and the verdicts carry it, instead of guessing', async () => {
    const result = await occupancyAudit(
      fakePorts({ noRegistry: true }),
      { camera: CAM, zone: 'Bay', timeZone: TZ },
      NOW,
    )
    expect(result.unreadable.join(' ')).toContain('registry history: logs unreachable')
    expect(result.registryEvents).toEqual({ read: false, complete: false, count: 0 })
    const first = result.flips.items.find((f) => f.atMs === T_FREE_1)
    expect(first?.verdict.verdict).not.toBe('occlusion')
    expect(first?.verdict.missing.join(' ')).toContain('registry events')
  })

  it('a failed track read is unreadable and no verdict claims there was no occluder', async () => {
    const result = await occupancyAudit(
      fakePorts({ failTracks: true }),
      { camera: CAM, zone: 'Bay', timeZone: TZ },
      NOW,
    )
    expect(result.unreadable.join(' ')).toContain('zone tracks: track store busy')
    for (const f of result.flips.items) {
      expect(f.verdict.missing.join(' ')).toContain('tracks of the zone')
    }
  })

  it('a failed notification history leaves the rules unread-free flips to the series and names the failure', async () => {
    const result = await occupancyAudit(
      fakePorts({ failHistory: true }),
      { camera: CAM, zone: 'Bay', timeZone: TZ },
      NOW,
    )
    expect(result.unreadable.join(' ')).toContain('notification history: outbox offline')
    expect(result.flips.notified).toBe(0)
  })

  it('refuses an unknown or ambiguous zone with the candidates, and never serves log lines', async () => {
    const ports = fakePorts()
    await expect(occupancyAudit(ports, { camera: CAM, zone: 'nothing' }, NOW)).rejects.toThrow(
      /"Bay".*"Lane"/,
    )
    await expect(occupancyAudit(ports, { camera: CAM }, NOW)).rejects.toThrow(/name the zone/)
    const ok = await occupancyAudit(ports, { camera: CAM, zone: 'Bay' }, NOW)
    expect(ok.logs.notAvailable).toContain('hub_logs')
  })
})
