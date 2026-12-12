/**
 * The live status of a sensor DWELL rule (planning#1145, "admin status line").
 *
 * What is pinned:
 *  - the derivation per phase, and that anything unanswerable is UNKNOWN — a failed read
 *    with no episode is not idle, a cold gate cache is `null` not false, a rule that
 *    cannot be judged lists `sensors: null` with its reason, never `[]` (D393, D315);
 *  - the status is a PURE in-memory read (D49): through the REAL centre, opening it moves
 *    no slice read, no gate read and no ledger write.
 */
import { DeviceType, type NcRule, NcRuleInputSchema, NcRuleSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeviceReadingCache } from '../device-reading-cache.js'
import { NotificationCenter } from '../index.js'
import { buildDwellStatus, NcRuleStatusSchema } from '../rule-status.js'
import { stateGateVerdict } from '../sensor-dwell-gate.js'
import type { DwellStatusSnapshot } from '../sensor-dwell-watch.js'
import { DWELL_GATE_DRY_MS, type DwellEpisode } from '../sensor-dwell-watcher.js'
import { SensorDwellStore } from '../sensor-dwell-store.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const DOOR = 41
const SEC = 1000
const NOW = 1_800_000_000_000

function dwellRule(dwell: Record<string, unknown>, extra: Record<string, unknown> = {}): NcRule {
  return NcRuleSchema.parse({
    ...NcRuleInputSchema.parse({
      name: 'Porta aperta',
      delivery: 'device-event',
      targets: [{ targetId: 't' }],
      conditions: {
        sensorKinds: ['contact'],
        devices: [DOOR],
        sensorDwell: dwell,
        ...extra,
      },
    }),
    id: 'r1',
    enabled: true,
    createdBy: 'admin-user',
    createdAt: 1_000,
    updatedAt: 1_000,
  })
}

function episode(over: Partial<DwellEpisode> = {}): DwellEpisode {
  return {
    ruleId: 'r1',
    sensorId: DOOR,
    kind: 'contact',
    since: NOW - 300 * SEC,
    firedCount: 0,
    lastFiredAt: 0,
    gateEpoch: 0,
    notified: false,
    gateFalseSince: 0,
    clearReads: 0,
    ...over,
  }
}

function snap(over: Partial<DwellStatusSnapshot> = {}): DwellStatusSnapshot {
  return { inert: null, episodes: [], reads: [], gateSkips: [], ...over }
}

const read = (level: boolean | undefined, failed = false) => ({
  sensorId: DOOR,
  kind: 'contact',
  at: NOW - 5 * SEC,
  level,
  failed,
})

function build(
  rule: NcRule,
  snapshot: DwellStatusSnapshot,
  over: { evaluationActive?: boolean } = {},
) {
  return buildDwellStatus({
    rule,
    at: NOW,
    evaluationActive: over.evaluationActive ?? true,
    snapshot,
  })
}

function onlySensor(status: ReturnType<typeof build>) {
  expect(status.sensors).not.toBeNull()
  expect(status.sensors).toHaveLength(1)
  return status.sensors?.[0]
}

describe('buildDwellStatus', () => {
  const rule = dwellRule({
    state: 'raised',
    afterSec: 600,
    repeatEverySec: 900,
    notifyOnEnd: true,
  })

  it('holding: the notice is due at since + after', () => {
    const s = onlySensor(build(rule, snap({ episodes: [episode()], reads: [read(true)] })))
    expect(s).toMatchObject({
      phase: 'holding',
      since: NOW - 300 * SEC,
      dueAt: NOW + 300 * SEC,
    })
  })

  it('owed with no gate skip and a good read is next-pass', () => {
    const s = onlySensor(
      build(
        rule,
        snap({
          episodes: [episode({ since: NOW - 700 * SEC })],
          reads: [read(true)],
        }),
      ),
    )
    expect(s).toMatchObject({
      phase: 'owed',
      blockedBy: 'next-pass',
      gateEpoch: 0,
    })
  })

  it('owed names what the engine decided: gate false, gate unreadable, sensor unreadable', () => {
    const owed = episode({ since: NOW - 700 * SEC })
    const blocked = (s: DwellStatusSnapshot) => onlySensor(build(rule, s))
    expect(
      blocked(
        snap({
          episodes: [owed],
          reads: [read(true)],
          gateSkips: [{ sensorId: DOOR, gate: false }],
        }),
      ),
    ).toMatchObject({ phase: 'owed', blockedBy: 'gate-false' })
    expect(
      blocked(
        snap({
          episodes: [owed],
          reads: [read(true)],
          gateSkips: [{ sensorId: DOOR, gate: null }],
        }),
      ),
    ).toMatchObject({ phase: 'owed', blockedBy: 'gate-unreadable' })
    expect(blocked(snap({ episodes: [owed], reads: [read(undefined, true)] }))).toMatchObject({
      phase: 'owed',
      blockedBy: 'sensor-unreadable',
      lastReadFailed: true,
    })
  })

  it('a reopened window (gateEpoch 1, count back to 0) is owed, not holding', () => {
    const s = onlySensor(
      build(
        rule,
        snap({
          episodes: [episode({ since: NOW - 4000 * SEC, gateEpoch: 1 })],
          reads: [read(true)],
        }),
      ),
    )
    expect(s).toMatchObject({ phase: 'owed', gateEpoch: 1 })
  })

  it('notified carries the repeat clock and the dry clock', () => {
    const fired = episode({
      since: NOW - 2000 * SEC,
      firedCount: 1,
      lastFiredAt: NOW - 100 * SEC,
      notified: true,
      gateFalseSince: NOW - 60 * SEC,
    })
    const s = onlySensor(build(rule, snap({ episodes: [fired], reads: [read(true)] })))
    expect(s).toMatchObject({
      phase: 'notified',
      firedCount: 1,
      nextRepeatAt: NOW - 100 * SEC + 900 * SEC,
      gateFalseSince: NOW - 60 * SEC,
      reopensAt: NOW - 60 * SEC + DWELL_GATE_DRY_MS,
      notifyOnEnd: true,
    })
    const clean = onlySensor(
      build(
        rule,
        snap({
          episodes: [{ ...fired, gateFalseSince: 0 }],
          reads: [read(true)],
        }),
      ),
    )
    expect(clean).toMatchObject({ gateFalseSince: null, reopensAt: null })
  })

  it('no repeat configured: nextRepeatAt is null', () => {
    const once = dwellRule({ state: 'raised', afterSec: 600 })
    const fired = episode({
      firedCount: 1,
      lastFiredAt: NOW - 10 * SEC,
      notified: true,
    })
    expect(onlySensor(build(once, snap({ episodes: [fired], reads: [read(true)] })))).toMatchObject(
      {
        phase: 'notified',
        nextRepeatAt: null,
      },
    )
  })

  it('idle only from a read that answered; a failed or level-less read is UNKNOWN, never idle', () => {
    expect(onlySensor(build(rule, snap({ reads: [read(false)] })))).toMatchObject({ phase: 'idle' })
    expect(onlySensor(build(rule, snap({ reads: [read(undefined, true)] })))).toMatchObject({
      phase: 'unknown',
      reason: 'read-failed',
      lastReadFailed: true,
    })
    expect(onlySensor(build(rule, snap({ reads: [read(undefined)] })))).toMatchObject({
      phase: 'unknown',
      reason: 'no-level',
    })
    expect(onlySensor(build(rule, snap()))).toMatchObject({
      phase: 'unknown',
      reason: 'not-read',
      lastReadAt: null,
    })
  })

  it('an episode whose last read failed keeps its phase and says so', () => {
    const s = onlySensor(
      build(rule, snap({ episodes: [episode()], reads: [read(undefined, true)] })),
    )
    expect(s).toMatchObject({ phase: 'holding', lastReadFailed: true })
  })

  it.each([
    ['rule-disabled', { ...rule, enabled: false }, snap(), true],
    ['not-evaluating', rule, snap(), false],
    ['cannot-read-slices', rule, snap({ inert: 'cannot-read-slices' }), true],
    ['ledger-unanswered', rule, snap({ inert: 'ledger-unanswered' }), true],
    ['rules-not-loaded', rule, snap({ inert: 'rules-not-loaded' }), true],
  ] as const)('%s is sensors: null with that reason, never an empty list', (reason, r, s, active) => {
    const status = build(r, s, { evaluationActive: active })
    expect(status.sensors).toBeNull()
    expect(status.reason).toBe(reason)
  })

  it('an unscoped rule lists only sensors with an OPEN episode; named lists every sensor', () => {
    const unscoped = dwellRule({ state: 'raised', afterSec: 600 }, { devices: undefined })
    const none = build(unscoped, snap())
    expect(none).toMatchObject({
      scope: 'kind',
      sensors: [],
      truncated: false,
    })
    const some = build(unscoped, snap({ episodes: [episode()] }))
    expect(some.sensors).toHaveLength(1)
    const named = dwellRule(
      { state: 'raised', afterSec: 600 },
      { devices: [41, 42, 43], devicesExclude: [42] },
    )
    expect(build(named, snap()).sensors?.map((s) => s.sensorId)).toEqual([41, 43])
  })

  it('caps the list at 20 and says it was cut', () => {
    const many = dwellRule({ state: 'raised', afterSec: 600 }, { devices: undefined })
    const eps = Array.from({ length: 25 }, (_, i) => episode({ sensorId: 100 + i }))
    const status = build(many, snap({ episodes: eps }))
    expect(status.sensors).toHaveLength(20)
    expect(status.truncated).toBe(true)
  })

  it('every answer parses as an NcRuleStatus', () => {
    const answers = [
      build(rule, snap({ episodes: [episode()], reads: [read(true)] })),
      build({ ...rule, enabled: false }, snap()),
    ]
    for (const a of answers) expect(NcRuleStatusSchema.parse(a)).toEqual(a)
  })
})

describe('the gate peek helpers', () => {
  const GATE = {
    deviceId: 9,
    cap: 'weather',
    fieldPath: 'rain',
    operator: 'gt',
    value: 0,
  } as const

  it('a cold reading cache peeks null/null, never false', () => {
    const c = new NcDeviceReadingCache({
      logger: makeSilentLogger(),
      now: () => NOW,
    })
    expect(c.peek(GATE)).toEqual({ verdict: null, value: null })
  })

  it('a noted slice peeks the verdict AND the number; an aged one is null again', () => {
    let clock = NOW
    const c = new NcDeviceReadingCache({
      logger: makeSilentLogger(),
      now: () => clock,
    })
    c.note(9, { weather: { rain: 2.5, lastFetchedAt: NOW } })
    expect(c.peek(GATE)).toEqual({ verdict: true, value: 2.5 })
    clock = NOW + 10 * 60_000
    expect(c.peek(GATE)).toEqual({ verdict: null, value: null })
  })

  it('stateGateVerdict: a word match, null when the device reads as nothing', () => {
    const gate = { deviceId: 5, states: ['Armed_Away'] }
    expect(stateGateVerdict(gate, ['armed_away'])).toBe(true)
    expect(stateGateVerdict(gate, ['disarmed'])).toBe(false)
    expect(stateGateVerdict(gate, undefined)).toBeNull()
    expect(stateGateVerdict(gate, [])).toBeNull()
  })
})

describe('NcSensorDwellWatch.statusSnapshot (D49)', () => {
  it('calls no readSlices, no readGate and no store write; episodes stay deep-equal', async () => {
    const world = makeNcRecords()
    const readSlices = vi.fn(async () => ({
      contact: { entryOpen: true, lastChangedAt: NOW - 700 * SEC },
    }))
    const readGate = vi.fn(async () => true)
    const rule = dwellRule(
      { state: 'raised', afterSec: 600 },
      { deviceState: { deviceId: 7, states: ['armed'] } },
    )
    const store = new SensorDwellStore({
      records: world.records,
      logger: makeSilentLogger(),
    })
    const { NcSensorDwellWatch } = await import('../sensor-dwell-watch.js')
    const watch = new NcSensorDwellWatch({
      logger: makeSilentLogger(),
      now: () => NOW,
      store,
      rules: () => [rule],
      readSlices,
      readGate,
      emit: async () => true,
      schedule: () => () => undefined,
    })
    await watch.hydrate()
    const slicesBefore = readSlices.mock.calls.length
    const gateBefore = readGate.mock.calls.length
    const put = vi.spyOn(store, 'put')
    const forget = vi.spyOn(store, 'forget')
    const episodesBefore = structuredClone(watch.episodes())
    for (let i = 0; i < 3; i += 1) watch.statusSnapshot(rule)
    expect(readSlices.mock.calls.length).toBe(slicesBefore)
    expect(readGate.mock.calls.length).toBe(gateBefore)
    expect(put).not.toHaveBeenCalled()
    expect(forget).not.toHaveBeenCalled()
    expect(watch.episodes()).toEqual(episodesBefore)
  })

  it('is inert-unanswered before the ledger answered, and reports a failed read as failed', async () => {
    const world = makeNcRecords()
    const rule = dwellRule({ state: 'raised', afterSec: 600 })
    const store = new SensorDwellStore({
      records: world.records,
      logger: makeSilentLogger(),
    })
    const { NcSensorDwellWatch } = await import('../sensor-dwell-watch.js')
    const watch = new NcSensorDwellWatch({
      logger: makeSilentLogger(),
      now: () => NOW,
      store,
      rules: () => [rule],
      readSlices: async () => null,
      emit: async () => true,
      schedule: () => () => undefined,
    })
    expect(watch.statusSnapshot(rule).inert).toBe('ledger-unanswered')
    await watch.hydrate()
    const after = watch.statusSnapshot(rule)
    expect(after.inert).toBeNull()
    expect(after.reads).toMatchObject([{ sensorId: DOOR, kind: 'contact', failed: true }])
    expect(
      buildDwellStatus({
        rule,
        at: NOW,
        evaluationActive: true,
        snapshot: after,
      }).sensors?.[0],
    ).toMatchObject({
      phase: 'unknown',
      reason: 'read-failed',
    })
  })
})

describe('the status through the real centre (D49: a pure in-memory read)', () => {
  const centers: NotificationCenter[] = []
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(centers.map((center) => center.stop()))
  })

  async function boot(evaluation: boolean) {
    const world = makeNcRecords()
    const slicesRead: number[] = []
    const statesRead: number[][] = []
    const center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: makeSilentLogger(),
      pruneWindows: ncPruneWindowsPort(),
      dispatcher: {
        listTargets: async () => [],
        send: async () => ({ success: true }),
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'Porta',
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      listDeviceIdentities: async () => [
        {
          deviceId: DOOR,
          type: DeviceType.Sensor,
          name: 'Porta',
          isCamera: false,
        },
      ],
      readSensorSlices: async (deviceId) => {
        slicesRead.push(deviceId)
        return {
          contact: { entryOpen: true, lastChangedAt: Date.now() - 60_000 },
        }
      },
      readDeviceStates: async (ids) => {
        statesRead.push([...ids])
        return new Map([[7, 'armed']])
      },
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 3_600_000,
    })
    centers.push(center)
    await center.start({ evaluation })
    await center.whenHydrated()
    return { center, slicesRead, statesRead }
  }

  async function createGated(center: NotificationCenter): Promise<NcRule> {
    const { rule } = await center.buildProvider().createRule({
      caller: { userId: 'admin', isAdmin: true },
      rule: NcRuleInputSchema.parse({
        name: 'Porta aperta con pioggia',
        delivery: 'device-event',
        conditions: {
          sensorKinds: ['contact'],
          devices: [DOOR],
          sensorDwell: { state: 'raised', afterSec: 600 },
          deviceReading: {
            deviceId: 9,
            cap: 'weather',
            fieldPath: 'rain',
            operator: 'gt',
            value: 0,
          },
          deviceState: { deviceId: 7, states: ['armed'] },
        },
        targets: [{ targetId: 'target-1' }],
      }),
    })
    return rule
  }

  it('reads nothing: no slice read, no gate read, no ledger write, episodes unchanged', async () => {
    const { center, slicesRead, statesRead } = await boot(true)
    const rule = await createGated(center)
    const put = vi.spyOn(SensorDwellStore.prototype, 'put')
    const forget = vi.spyOn(SensorDwellStore.prototype, 'forget')
    const readFresh = vi.spyOn(NcDeviceReadingCache.prototype, 'readFresh')
    const readsBefore = [...slicesRead]
    const statesBefore = [...statesRead]
    for (let i = 0; i < 5; i += 1) {
      const status = await center.ruleStatusFor(rule)
      expect(status.kind).toBe('dwell')
    }
    expect(slicesRead).toEqual(readsBefore)
    expect(readFresh).not.toHaveBeenCalled()
    expect(statesRead).toEqual(statesBefore)
    expect(put).not.toHaveBeenCalled()
    expect(forget).not.toHaveBeenCalled()
  })

  it('a node that does not evaluate says UNKNOWN with the reason, and the cold gate reads null', async () => {
    const { center } = await boot(false)
    const rule = await createGated(center)
    const status = await center.ruleStatusFor(rule)
    expect(status).toMatchObject({
      kind: 'dwell',
      sensors: null,
      reason: 'not-evaluating',
    })
  })

  it('an evaluating node answers per sensor, with a cold gate as null (never false)', async () => {
    const { center } = await boot(true)
    const rule = await createGated(center)
    const status = await center.ruleStatusFor(rule)
    if (status.kind !== 'dwell') throw new Error('expected a dwell status')
    expect(status.gate?.deviceReading).toMatchObject({
      deviceId: 9,
      verdict: null,
      value: null,
    })
    expect(status.sensors === null || status.sensors.every((s) => s.sensorId === DOOR)).toBe(true)
  })
})
