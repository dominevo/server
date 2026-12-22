/**
 * The registry writes its decisions into the durable ledger (D1210), through the
 * real store over the in-memory records engine: a witnessed departure arms a
 * strike (`armedBy`) and retires the entry (`cause`, `reason`, `absentReads`,
 * `strikeAgeMs`, `parkedForMs`), and a ledger that is missing is said once.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnalyticsRecordsNow, type FakeRecords } from '../../../__tests__/fake-records.js'
import { makeLogRecorder } from '../../../__tests__/test-helpers.js'
import { wireParkedRegistryEventLedger } from '../../../store/event-ledger-wiring.js'
import { ParkedRegistryEventStore } from '../../../store/parked-registry-event-store.js'
import { RegistryEventRecorder } from '../registry-event-recorder.js'
import { StationaryObjectRegistry } from '../stationary-registry.js'
import type { StationaryEntry } from '../stationary-types.js'

const DEV = 617
const T0 = 1_789_000_000_000
const W = 1920
const H = 1080
const PARKED = { x: 200, y: 100, w: 1100, h: 840 }
const PARTIAL = { x: 500, y: 100, w: 1100, h: 840 }
const OTHER = { x: 1500, y: 800, w: 120, h: 100 }

const entry: StationaryEntry = {
  id: '2bd4fb28',
  deviceId: DEV,
  className: 'vehicle',
  bbox: PARKED,
  frameWidth: W,
  frameHeight: H,
  firstSeenAt: T0 - 3_600_000,
  becameStationaryAt: T0 - 3_600_000,
  lastConfirmedAt: T0,
}

type Box = { x: number; y: number; w: number; h: number }

function frame(
  reg: StationaryObjectRegistry,
  at: number,
  boxes: readonly Box[],
  moving: readonly number[] = [],
): void {
  reg.noteFrame(DEV, at)
  const res = reg.filter({
    deviceId: DEV,
    detections: boxes.map((bbox) => ({ bbox, className: 'vehicle' })),
    frameWidth: W,
    frameHeight: H,
    timestamp: at,
    movingIndices: new Set(moving),
  })
  reg.applyFrameOutcome({
    deviceId: DEV,
    confirmed: res.confirmed,
    woken: res.woken,
    timestamp: at,
  })
}

describe('the registry records its decisions in the ledger', () => {
  let world: FakeRecords
  let store: ParkedRegistryEventStore
  let reg: StationaryObjectRegistry
  let log: ReturnType<typeof makeLogRecorder>

  beforeEach(async () => {
    world = makeAnalyticsRecordsNow()
    log = makeLogRecorder()
    store = new ParkedRegistryEventStore({
      logger: log.logger,
      ledger: wireParkedRegistryEventLedger({ records: world.records }),
    })
    const recorder = new RegistryEventRecorder({ logger: log.logger, store: () => store })
    reg = new StationaryObjectRegistry({
      records: world.records,
      logger: log.logger,
      entryTtlMs: 300_000,
      onEvent: (e) => recorder.record(e),
    })
    await reg.promote(entry)
    for (let t = 0; t < 10_000; t += 1_000) frame(reg, T0 + t, [PARKED, OTHER])
  })

  it('a witnessed departure leaves a strike-armed row and a retired row with the facts of the retirement', async () => {
    const t1 = T0 + 600_000
    frame(reg, t1, [PARTIAL], [0])
    for (let t = t1 + 1_000; t <= t1 + 12_000; t += 1_000) frame(reg, t, [OTHER])
    expect(reg.count(DEV)).toBe(0)

    await vi.waitFor(async () => {
      const { events } = await store.window({
        deviceId: DEV,
        from: 0,
        to: T0 + 1_000_000,
        limit: 50,
      })
      expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(['strike-armed', 'retired']))
    })
    const { events } = await store.window({ deviceId: DEV, from: 0, to: T0 + 1_000_000, limit: 50 })
    const armed = events.find((e) => e.kind === 'strike-armed')
    const retired = events.find((e) => e.kind === 'retired')
    expect(armed).toMatchObject({ entryId: '2bd4fb28', armedBy: 'witnessed-movement' })
    expect(retired).toMatchObject({ entryId: '2bd4fb28', className: 'vehicle', reason: 'departed' })
    expect(retired?.cause).toEqual(expect.any(String))
    expect(retired?.absentReads).toEqual(expect.any(Number))
  })
})

describe('RegistryEventRecorder without a ledger', () => {
  it('says once, with the device tag, that events are not being recorded, and never throws', () => {
    const log = makeLogRecorder()
    const recorder = new RegistryEventRecorder({ logger: log.logger, store: () => null })

    recorder.record({ kind: 'retired', at: T0, deviceId: 4 })
    recorder.record({ kind: 'retired', at: T0 + 1, deviceId: 4 })

    const warns = log.entries.filter((e) => e.level === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0]?.extras?.tags).toEqual({ deviceId: 4 })
  })
})
