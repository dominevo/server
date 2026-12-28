import { type NcRule, NcRuleInputSchema } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcIncomingEvent } from '../event-intake.js'
import type { NcLinkedStillsRequest } from '../live-intake.js'
import { DWELL_GATE_DRY_MS } from '../sensor-dwell-watcher.js'
import { NcSensorDwellWatch, type SensorSlices } from '../sensor-dwell-watch.js'
import { SensorDwellStore } from '../sensor-dwell-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

// planning#1145 — the host: slice reads, the ledger, the timers and the one door.
const SEC = 1000
const DOOR = 41
const T0 = 1_000_000

function makeRule(dwell: Record<string, unknown>, extra: Record<string, unknown> = {}): NcRule {
  return {
    ...NcRuleInputSchema.parse({
      name: 'Porta aperta',
      delivery: 'device-event',
      targets: [{ targetId: 't' }],
      conditions: { sensorKinds: ['contact'], devices: [DOOR], sensorDwell: dwell, ...extra },
    }),
    id: 'r1',
    enabled: true,
  } as NcRule
}

const openSlice = (at: number): SensorSlices => ({
  contact: { entryOpen: true, lastChangedAt: at },
})
const closedSlice = (at: number): SensorSlices => ({
  contact: { entryOpen: false, lastChangedAt: at },
})

interface Harness {
  readonly world: ReturnType<typeof makeNcRecords>
  readonly log: ReturnType<typeof makeLogRecorder>
  clock: number
  rules: NcRule[] | null
  slices: Map<number, SensorSlices | null>
  emitted: NcIncomingEvent[]
  matched: boolean
  linked: Map<number, number[]>
  muted: Set<number>
  candidates: number[]
  stillsAsked: NcLinkedStillsRequest[]
  /** What a fresh read of the rule's gates answers; `wired: false` = no reader at all. */
  gate: boolean | null
  gateWired: boolean
  alarmRule: boolean
  timers: Array<{ at: number; run: () => void; live: boolean }>
  boot(): NcSensorDwellWatch
}

function harness(): Harness {
  const world = makeNcRecords()
  const log = makeLogRecorder()
  const h: Harness = {
    world,
    log,
    clock: T0,
    rules: [],
    slices: new Map(),
    emitted: [],
    matched: true,
    linked: new Map(),
    muted: new Set(),
    candidates: [],
    stillsAsked: [],
    gate: true,
    gateWired: true,
    alarmRule: false,
    timers: [],
    boot() {
      return new NcSensorDwellWatch({
        logger: log.logger,
        now: () => h.clock,
        store: new SensorDwellStore({ records: world.records, logger: log.logger }),
        rules: () => h.rules,
        readSlices: async (id) => h.slices.get(id) ?? null,
        sensorCandidates: () => h.candidates,
        linkedCamerasOf: async (id) => h.linked.get(id) ?? [],
        unmutedCameras: (ids) => ids.filter((id) => !h.muted.has(id)),
        beginLinkedStills: (request) => {
          h.stillsAsked.push(request)
          return undefined
        },
        hearsDoorAsAlarm: () => h.alarmRule,
        ...(h.gateWired ? { readGate: async () => h.gate } : {}),
        emit: async (event) => {
          h.emitted.push(event)
          return h.matched
        },
        schedule: (run, delay) => {
          const t = { at: h.clock + delay, run, live: true }
          h.timers.push(t)
          return () => {
            t.live = false
          }
        },
      })
    },
  }
  return h
}

const phases = (h: Harness) => h.emitted.map((e) => e.subject.sensorDwell?.phase)

describe('NcSensorDwellWatch', () => {
  let h: Harness
  beforeEach(() => {
    h = harness()
  })

  it('fires once at the deadline, through the one door, for its own rule only', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    expect(h.emitted).toHaveLength(0)
    h.clock = T0 + 599 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(0)
    h.clock = T0 + 600 * SEC
    await watch.tick()
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
    const event = h.emitted[0]
    expect(event?.controls?.onlyRuleId).toBe('r1')
    expect(event?.origin).toBe('sensor')
    expect(event?.subject).toMatchObject({
      kind: 'device-event',
      deviceId: DOOR,
      sensorKind: 'contact',
      recordId: `dwell:${DOOR}:${T0}:0:0`,
      timestamp: T0 + 600 * SEC,
      sensorDwell: { phase: 'first', n: 0, sinceMs: T0, heldMs: 600 * SEC },
    })
  })

  it('a lock left open is its bolt; for a rule of the alarm it is the door too', async () => {
    const heldFor = async (alarmRule: boolean, boltState: string): Promise<number> => {
      h = harness()
      h.alarmRule = alarmRule
      h.rules = [makeRule({ state: 'raised', afterSec: 60 }, { sensorKinds: ['lock'] })]
      h.slices.set(DOOR, { 'lock-control': { state: 'door-open', boltState, lastChangedAt: T0 } })
      const watch = h.boot()
      await watch.hydrate()
      h.clock = T0 + 60 * SEC
      await watch.tick()
      return h.emitted.length
    }
    expect(await heldFor(false, 'locked')).toBe(0)
    expect(await heldFor(false, 'unlocked')).toBe(1)
    expect(await heldFor(true, 'locked')).toBe(1)
  })

  it('a timer deadline fires without waiting for the tick', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    const timer = h.timers.filter((t) => t.live).at(-1)
    expect(timer?.at).toBe(T0 + 60 * SEC)
    h.clock = T0 + 60 * SEC
    timer?.run()
    await watch.tick() // joins the chain the timer started
    expect(h.emitted).toHaveLength(1)
  })

  it('a clear before the deadline cancels: nothing fires, the row is gone', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600, notifyOnEnd: true })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    h.slices.set(DOOR, closedSlice(T0 + 10 * SEC))
    h.clock = T0 + 10 * SEC
    watch.observeLive({
      kind: 'device-event',
      recordId: 'x',
      deviceId: DOOR,
      timestamp: h.clock,
      classNames: [],
      zones: [],
      source: 'sensor',
      sensorKind: 'contact',
      sensorRaised: false,
    })
    h.clock = T0 + 700 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(0)
    expect(watch.episodes()).toEqual([])
    expect(
      await new SensorDwellStore({ records: h.world.records, logger: h.log.logger }).load(),
    ).toEqual([])
  })

  it('repeats and stops at maxRepeats; the end follow-up comes only after a fire', async () => {
    h.rules = [
      makeRule({
        state: 'raised',
        afterSec: 100,
        repeatEverySec: 60,
        maxRepeats: 1,
        notifyOnEnd: true,
      }),
    ]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    for (const at of [100, 160, 220, 400]) {
      h.clock = T0 + at * SEC
      await watch.tick()
    }
    expect(phases(h)).toEqual(['first', 'repeat'])
    h.slices.set(DOOR, closedSlice(T0 + 500 * SEC))
    h.clock = T0 + 500 * SEC
    await watch.tick()
    expect(phases(h)).toEqual(['first', 'repeat']) // one clear read is not an end
    h.clock = T0 + 530 * SEC
    await watch.tick()
    expect(phases(h)).toEqual(['first', 'repeat', 'end'])
    expect(h.emitted[2]?.subject.recordId).toBe(`dwell:${DOOR}:${T0}:0:end`)
  })

  it('no end follow-up when nothing was sent, and none when notifyOnEnd is off', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600, notifyOnEnd: true })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    h.slices.set(DOOR, closedSlice(T0 + 5 * SEC))
    for (const at of [30, 60]) {
      h.clock = T0 + at * SEC
      await watch.tick()
    }
    expect(h.emitted).toEqual([])
  })

  it('an unknown or unreadable slice is inert and says nothing started', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 1 })]
    const watch = h.boot()
    h.slices.set(DOOR, { contact: { entryOpen: true, lastChangedAt: 0 } }) // placeholder
    await watch.hydrate()
    h.slices.set(DOOR, null)
    h.clock = T0 + 100 * SEC
    await watch.tick()
    expect(h.emitted).toEqual([])
    expect(watch.episodes()).toEqual([])
  })

  it('restart mid-hold resumes at the ORIGINAL deadline', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    h.slices.set(DOOR, openSlice(T0))
    await h.boot().hydrate()
    h.clock = T0 + 300 * SEC
    const second = h.boot()
    await second.hydrate()
    expect(second.episodes()[0]?.since).toBe(T0)
    h.clock = T0 + 599 * SEC
    await second.tick()
    expect(h.emitted).toHaveLength(0)
    h.clock = T0 + 600 * SEC
    await second.tick()
    expect(h.emitted).toHaveLength(1)
  })

  it('a deadline that passed during downtime fires ONCE, and a second boot does not re-fire', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    h.slices.set(DOOR, openSlice(T0))
    await h.boot().hydrate()
    h.clock = T0 + 5_000 * SEC // the hub was down past the deadline
    const second = h.boot()
    await second.hydrate()
    expect(h.emitted).toHaveLength(1)
    expect(h.emitted[0]?.subject.sensorDwell?.heldMs).toBe(5_000 * SEC)
    const third = h.boot()
    await third.hydrate()
    await third.tick()
    expect(h.emitted).toHaveLength(1)
  })

  it('a ledger that did not answer at boot fires nothing and re-arms nothing', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 1 })]
    h.slices.set(DOOR, openSlice(T0))
    const failing = {
      load: async () => [],
      hasAnswered: () => false,
      put: async () => undefined,
      forget: async () => undefined,
      evictDevice: () => 0,
    }
    h.clock = T0 + 100 * SEC
    const watch = new NcSensorDwellWatch({
      logger: h.log.logger,
      now: () => h.clock,
      store: failing as unknown as SensorDwellStore,
      rules: () => h.rules,
      readSlices: async (id) => h.slices.get(id) ?? null,
      emit: async (event) => {
        h.emitted.push(event)
        return true
      },
    })
    await watch.hydrate()
    expect(h.emitted).toEqual([])
    expect(watch.episodes()).toEqual([])
  })

  it('a LOST "opened" starts from the slice lastChangedAt', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    const watch = h.boot()
    await watch.hydrate() // no slice yet
    h.slices.set(DOOR, openSlice(T0 - 500 * SEC))
    h.clock = T0
    await watch.tick()
    expect(watch.episodes()[0]?.since).toBe(T0 - 500 * SEC)
    h.clock = T0 + 100 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
    expect(h.emitted[0]?.subject.sensorDwell?.sinceMs).toBe(T0 - 500 * SEC)
  })

  it('a LOST "closed" ends only after two agreeing reads; one failed read keeps the episode', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60, notifyOnEnd: true })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick() // fired
    h.slices.set(DOOR, closedSlice(T0 + 70 * SEC))
    h.clock = T0 + 90 * SEC
    await watch.tick()
    h.slices.set(DOOR, null) // a failed read in between
    h.clock = T0 + 120 * SEC
    await watch.tick()
    expect(watch.episodes()).toHaveLength(1)
    h.slices.set(DOOR, closedSlice(T0 + 70 * SEC))
    h.clock = T0 + 150 * SEC
    await watch.tick() // the second agreeing read
    expect(watch.episodes()).toEqual([])
    expect(phases(h)).toEqual(['first', 'end'])
  })

  it('the FRESH read before a fire: a sensor that left the state skips it, an unreadable one retries', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    h.slices.set(DOOR, null)
    h.clock = T0 + 60 * SEC
    await watch.tick()
    expect(h.emitted).toEqual([])
    expect(h.log.entries.some((e) => e.message.includes('fire skipped'))).toBe(true)
    h.slices.set(DOOR, closedSlice(T0 + 59 * SEC))
    await watch.tick()
    expect(h.emitted).toEqual([])
    h.slices.set(DOOR, openSlice(T0))
    h.clock = T0 + 90 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
  })

  it('an availability-recovery timestamp refresh does not reset since', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    h.slices.set(DOOR, openSlice(T0 + 200 * SEC)) // re-stamped, still open
    h.clock = T0 + 250 * SEC
    await watch.tick()
    expect(watch.episodes()[0]?.since).toBe(T0)
    h.clock = T0 + 600 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
  })

  it('a cover going opening then open is ONE episode', async () => {
    h.rules = [
      {
        ...makeRule({ state: 'raised', afterSec: 600 }),
        conditions: {
          sensorKinds: ['cover'],
          devices: [DOOR],
          sensorDwell: { state: 'raised', afterSec: 600 },
        },
      },
    ]
    h.slices.set(DOOR, { cover: { state: 'opening', lastChangedAt: T0 } })
    const watch = h.boot()
    await watch.hydrate()
    h.slices.set(DOOR, { cover: { state: 'open', lastChangedAt: T0 + 20 * SEC } })
    h.clock = T0 + 30 * SEC
    await watch.tick()
    expect(watch.episodes()).toHaveLength(1)
    expect(watch.episodes()[0]?.since).toBe(T0)
  })

  it('a rule that stops watching drops the episode and its row', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    h.rules = []
    await watch.tick()
    expect(watch.episodes()).toEqual([])
    expect(
      await new SensorDwellStore({ records: h.world.records, logger: h.log.logger }).load(),
    ).toEqual([])
  })

  it('an unloaded rule mirror drops nothing (D49)', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    h.rules = null
    await watch.tick()
    expect(watch.episodes()).toHaveLength(1)
  })

  it('every device line carries tags.deviceId', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60, notifyOnEnd: true })]
    h.slices.set(DOOR, openSlice(T0))
    h.matched = false
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    const lines = h.log.entries.filter((e) => e.message.startsWith('sensor dwell'))
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) expect(line.extras?.tags).toMatchObject({ deviceId: DOOR })
  })
})

describe('NcSensorDwellWatch — review fixes', () => {
  let h: Harness
  beforeEach(() => {
    h = harness()
  })

  it('a notice for a sensor linked to a camera carries the camera and asks for its live picture (D1070)', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60 })]
    h.slices.set(DOOR, openSlice(T0))
    h.linked.set(DOOR, [7, 8])
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
    expect(h.emitted[0]?.subject).toMatchObject({
      deviceId: 7,
      sourceDeviceId: DOOR,
      linkedSensorId: DOOR,
      linkedCameraIds: [7, 8],
      sensorDwell: { phase: 'first' },
    })
    expect(h.stillsAsked).toMatchObject([
      { sensorId: DOOR, sensorKind: 'contact', cameraIds: [7, 8], dwellRuleId: 'r1' },
    ])
  })

  it('a muted linked camera is left out; a sensor linked to nothing stays text-only', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60, repeatEverySec: 60 })]
    h.slices.set(DOOR, openSlice(T0))
    h.linked.set(DOOR, [7, 8])
    h.muted.add(7)
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    expect(h.emitted[0]?.subject.linkedCameraIds).toEqual([8])
    h.linked.set(DOOR, [])
    h.clock = T0 + 120 * SEC
    await watch.tick()
    expect(h.emitted[1]?.subject).toMatchObject({ deviceId: DOOR, linkedCameraIds: [] })
    expect(h.emitted[1]?.subject.linkedSensorId).toBeUndefined()
  })

  it('persists the fired count BEFORE the notice goes out (a crash between them re-sends nothing)', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60 })]
    h.slices.set(DOOR, openSlice(T0))
    const seen: number[] = []
    const reader = new SensorDwellStore({ records: h.world.records, logger: h.log.logger })
    const watch = h.boot()
    await watch.hydrate()
    const inner = watch as unknown as { deps: { emit: (e: NcIncomingEvent) => Promise<boolean> } }
    const realEmit = inner.deps.emit
    inner.deps.emit = async (event) => {
      seen.push((await reader.load())[0]?.firedCount ?? -1)
      return realEmit(event)
    }
    h.clock = T0 + 60 * SEC
    await watch.tick()
    expect(seen).toEqual([1])
  })

  it('a throw while firing one episode is logged with that sensor deviceId and does not stop the pass', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    const inner = watch as unknown as { watcher: { markFired: () => never } }
    inner.watcher.markFired = () => {
      throw new Error('boom')
    }
    h.clock = T0 + 60 * SEC
    await watch.tick()
    const failed = h.log.entries.filter(
      (e) => e.level === 'warn' && e.message.includes('fire failed'),
    )
    expect(failed).toHaveLength(1)
    expect(failed[0]?.extras?.tags).toEqual({ deviceId: DOOR })
  })

  it('drops an episode whose rule no longer covers the sensor (devices edited)', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    expect(watch.episodes()).toHaveLength(1)
    h.rules = [makeRule({ state: 'raised', afterSec: 600 }, { devices: [99] })]
    h.clock = T0 + 30 * SEC
    await watch.tick()
    expect(watch.episodes()).toEqual([])
    expect(
      await new SensorDwellStore({ records: h.world.records, logger: h.log.logger }).load(),
    ).toEqual([])
    h.clock = T0 + 700 * SEC
    await watch.tick()
    expect(h.emitted).toEqual([])
  })

  it('a rule naming no device finds a sensor whose edge was lost, on the throttled tick scan', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 600 }, { devices: [] })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate() // the directory is not warm yet: no candidates
    h.candidates = [DOOR]
    for (let tick = 1; tick <= 9; tick += 1) {
      h.clock = T0 + tick * 30 * SEC
      await watch.tick()
    }
    expect(watch.episodes()).toEqual([])
    h.clock = T0 + 10 * 30 * SEC
    await watch.tick()
    expect(watch.episodes()).toHaveLength(1)
    expect(watch.episodes()[0]?.since).toBe(T0)
  })

  it('a repeat is not swallowed by the rule cooldown; the first notice still is subject to it', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60, repeatEverySec: 60 })]
    h.slices.set(DOOR, openSlice(T0))
    const watch = h.boot()
    await watch.hydrate()
    for (const at of [60, 120]) {
      h.clock = T0 + at * SEC
      await watch.tick()
    }
    expect(h.emitted.map((e) => e.controls?.bypassCooldown)).toEqual([undefined, true])
  })
})

// planning#1145 slice 6 — the numeric gate joins the dwell: a window opened long before
// the rain is NOTIFIED the moment the rain starts, and a new shower in the same window
// notifies again under its own dedupe key.
const RAIN = {
  deviceReading: {
    deviceId: 9,
    cap: 'weather-station',
    fieldPath: 'rainRate',
    operator: 'gt',
    value: 0.2,
  },
}
const HOUR = 3_600 * SEC
const DRY = DWELL_GATE_DRY_MS

describe('NcSensorDwellWatch — gates (deviceState word, deviceReading number)', () => {
  let h: Harness
  beforeEach(() => {
    h = harness()
    h.rules = [makeRule({ state: 'raised', afterSec: 60 }, RAIN)]
    h.slices.set(DOOR, openSlice(T0))
  })

  it('a gate that reads FALSE keeps the episode open and uncounted; rain starting fires it at once', async () => {
    h.gate = false
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 2 * HOUR
    await watch.tick()
    await watch.tick()
    expect(h.emitted).toEqual([])
    expect(watch.episodes()).toMatchObject([{ since: T0, firedCount: 0, gateEpoch: 0 }])
    const skipped = h.log.entries.filter((e) => e.message.includes('a gate reads false'))
    expect(skipped.length).toBeGreaterThan(0)
    expect(skipped.every((e) => e.extras?.tags?.deviceId === DOOR)).toBe(true)
    h.gate = true
    h.clock += 30 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
    expect(h.emitted[0]?.subject).toMatchObject({
      recordId: `dwell:${DOOR}:${T0}:0:0`,
      sensorDwell: { phase: 'first', sinceMs: T0 },
    })
  })

  it('an UNREADABLE gate is inert too: nothing fires, nothing resets, the reason is logged', async () => {
    h.gate = null
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 90 * SEC
    await watch.tick()
    expect(h.emitted).toEqual([])
    expect(watch.episodes()).toMatchObject([{ firedCount: 0, gateEpoch: 0 }])
    expect(
      h.log.entries.some(
        (e) => e.message.includes('a gate could not be read') && e.extras?.tags?.deviceId === DOOR,
      ),
    ).toBe(true)
  })

  it('a gated rule with no gate reader fails closed', async () => {
    h.gateWired = false
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 90 * SEC
    await watch.tick()
    expect(h.emitted).toEqual([])
  })

  it('a refused deviceState word no longer burns the first notice', async () => {
    h.rules = [
      makeRule(
        { state: 'raised', afterSec: 60 },
        { deviceState: { deviceId: 42, states: ['armed_away'] } },
      ),
    ]
    h.gate = false
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 90 * SEC
    await watch.tick()
    expect(h.emitted).toEqual([])
    expect(watch.episodes()[0]?.firedCount).toBe(0)
    expect(
      (await new SensorDwellStore({ records: h.world.records, logger: h.log.logger }).load())[0]
        ?.firedCount,
    ).toBe(0)
    h.gate = true
    h.clock += 30 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
  })

  /** Fire once, then run the gate dry for DRY: the window is reopened (epoch 1). */
  async function fireThenDry(watch: NcSensorDwellWatch): Promise<void> {
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
    h.gate = false
    h.clock += 30 * SEC
    await watch.tick() // the dry clock starts
    expect(watch.episodes()).toMatchObject([{ gateEpoch: 0, firedCount: 1 }])
    h.clock += DRY
    await watch.tick()
  }

  it('a new shower in the same open window notifies AGAIN after a dry spell (no repeat configured)', async () => {
    const watch = h.boot()
    await fireThenDry(watch)
    expect(watch.episodes()).toMatchObject([{ since: T0, firedCount: 0, gateEpoch: 1 }])
    expect(h.emitted).toHaveLength(1)
    // …and it survives a restart: the sent key is never reused
    const reloaded = h.boot()
    await reloaded.hydrate()
    expect(reloaded.episodes()).toMatchObject([{ gateEpoch: 1, firedCount: 0, notified: true }])
    h.gate = true
    h.clock += 30 * SEC
    await reloaded.tick()
    expect(h.emitted.map((e) => e.subject.recordId)).toEqual([
      `dwell:${DOOR}:${T0}:0:0`,
      `dwell:${DOOR}:${T0}:1:0`,
    ])
    await reloaded.tick()
    expect(h.emitted).toHaveLength(2)
  })

  it('a FLAPPING gate (drizzle) notifies once: a true read clears the dry clock', async () => {
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    for (let i = 0; i < 12; i++) {
      h.gate = i % 2 === 1
      h.clock += 30 * SEC
      await watch.tick()
    }
    expect(h.emitted).toHaveLength(1)
    expect(watch.episodes()).toMatchObject([{ gateEpoch: 0, firedCount: 1, gateFalseSince: 0 }])
    // dry for less than the window, then wet: still one notice
    h.gate = false
    h.clock += 30 * SEC
    await watch.tick()
    h.clock += DRY - 60 * SEC
    await watch.tick()
    h.gate = true
    h.clock += 30 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
  })

  it('an unreadable read restarts the dry clock: false, null, false 31 min later does not reopen', async () => {
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    h.gate = false
    h.clock += 30 * SEC
    await watch.tick()
    h.gate = null
    h.clock += 10 * 60_000
    await watch.tick()
    expect(watch.episodes()).toMatchObject([{ gateFalseSince: 0 }])
    h.gate = false
    h.clock += 21 * 60_000
    await watch.tick()
    expect(watch.episodes()).toMatchObject([{ gateEpoch: 0, firedCount: 1 }])
    h.clock += DRY
    await watch.tick()
    expect(watch.episodes()).toMatchObject([{ gateEpoch: 1, firedCount: 0 }])
  })

  it('an unreadable gate never starts the dry clock, and a later false read only starts it', async () => {
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    h.gate = null
    h.clock += 30 * SEC
    await watch.tick()
    expect(watch.episodes()).toMatchObject([{ gateFalseSince: 0 }])
    h.gate = false
    h.clock += 30 * SEC
    await watch.tick()
    expect(watch.episodes()).toMatchObject([{ gateFalseSince: h.clock }])
    h.gate = null
    h.clock += DRY - 60 * SEC
    await watch.tick()
    expect(watch.episodes()).toMatchObject([{ gateFalseSince: 0, gateEpoch: 0 }])
    h.gate = false
    h.clock += 120 * SEC
    await watch.tick()
    expect(watch.episodes()).toMatchObject([{ gateEpoch: 0, firedCount: 1 }])
  })

  it('an unreadable gate after a notice does NOT reopen the window (an offline station is not dry)', async () => {
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    h.gate = null
    for (let i = 0; i < 5; i++) {
      h.clock += DRY
      await watch.tick()
    }
    expect(watch.episodes()).toMatchObject([{ firedCount: 1, gateEpoch: 0 }])
  })

  it('the end follow-up is sent after a reopen when the window closes with no second shower', async () => {
    h.rules = [makeRule({ state: 'raised', afterSec: 60, notifyOnEnd: true }, RAIN)]
    const watch = h.boot()
    await fireThenDry(watch)
    expect(watch.episodes()).toMatchObject([{ firedCount: 0, notified: true }])
    h.slices.set(DOOR, closedSlice(T0 + 5 * HOUR))
    for (let i = 0; i < 2; i++) {
      h.clock += 30 * SEC
      await watch.tick()
    }
    expect(phases(h)).toEqual(['first', 'end'])
    expect(h.emitted.at(-1)?.subject.recordId).toBe(`dwell:${DOOR}:${T0}:1:end`)
  })

  it('a throwing gate reader is logged with the error and the sensor deviceId', async () => {
    const watch = h.boot()
    const inner = watch as unknown as { deps: { readGate: () => Promise<boolean | null> } }
    inner.deps.readGate = async () => {
      throw new Error('panel unreachable')
    }
    await watch.hydrate()
    h.clock = T0 + 90 * SEC
    await watch.tick()
    expect(h.emitted).toEqual([])
    const line = h.log.entries.find((e) => e.message.includes('gate read failed'))
    expect(line?.extras?.meta).toMatchObject({
      error: expect.stringContaining('panel unreachable'),
    })
    expect(line?.extras?.tags).toMatchObject({ deviceId: 9 })
  })

  it('a skipped fire says it once per state change, not on every tick', async () => {
    h.gate = false
    const watch = h.boot()
    await watch.hydrate()
    for (let i = 0; i < 4; i++) {
      h.clock = T0 + 90 * SEC + i * 30 * SEC
      await watch.tick()
    }
    expect(h.log.entries.filter((e) => e.message.includes('a gate reads false'))).toHaveLength(1)
    h.gate = null
    h.clock += 30 * SEC
    await watch.tick()
    await watch.tick()
    expect(
      h.log.entries.filter((e) => e.message.includes('a gate could not be read')),
    ).toHaveLength(1)
  })

  it('a person’s rule that waits on a service value says once that it does not apply, not why', async () => {
    const serviceValue = {
      ref: { service: 'tides', item: 'cove', value: 'level' },
      operator: 'gt',
      value: 2,
    }
    h.rules = [
      { ...makeRule({ state: 'raised', afterSec: 60 }, { serviceValue }), ownerUserId: 'anna' },
    ]
    h.gate = true
    const watch = h.boot()
    await watch.hydrate()
    h.clock = T0 + 60 * SEC
    await watch.tick()
    expect(h.emitted).toHaveLength(1)
    // closed, then not known, then closed long enough to start again
    for (const gate of [false, null, false]) {
      h.gate = gate
      for (let past = 0; past <= DRY; past += DRY / 4) {
        h.clock += DRY / 4
        await watch.tick()
      }
    }
    const said = h.log.entries.map(({ message }) => message)
    expect(said.filter((line) => line.includes('fire skipped'))).toEqual([
      'sensor dwell fire skipped: the rule does not apply now',
    ])
    expect(said.join()).not.toMatch(/gate/)
  })
})
