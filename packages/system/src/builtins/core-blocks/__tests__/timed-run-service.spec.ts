import { DeviceRole, DeviceType, type TimedRunStatus } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { TimedRunRowBody } from '../record-kinds.js'
import {
  TimedRunService,
  type TimedRunActuation,
  type TimedRunRows,
  type DeviceKind,
} from '../timed-run/timed-run-service.js'
import { recordingLogger } from './fixtures.js'

const HEATER = 5
const FOUNTAIN = 6
/** A plain switch: any device with a switch is offered a timed run (D1097). */
const PLAIN_SWITCH = 7
const T0 = 1_000_000

function fakeRows(seed: Record<number, TimedRunRowBody> = {}) {
  const rows = new Map<number, TimedRunRowBody>(
    Object.entries(seed).map(([id, body]) => [Number(id), body]),
  )
  const api: TimedRunRows = {
    get: async (deviceId) => rows.get(deviceId) ?? null,
    put: async (deviceId, body) => {
      rows.set(deviceId, body)
    },
    remove: async (deviceId) => {
      rows.delete(deviceId)
    },
    all: async () => [...rows.entries()].map(([deviceId, body]) => ({ deviceId, body })),
  }
  return { rows, api }
}

function harness(
  options: {
    seed?: Record<number, TimedRunRowBody>
    failOff?: boolean
    failOn?: boolean
    /** What each device reads as; absent is a state nobody can read. */
    on?: Record<number, boolean | null>
  } = {},
) {
  const clock = { now: T0 }
  const store = fakeRows(options.seed)
  const commands: { deviceId: number; actuator: string; on: boolean }[] = []
  const timers: { delayMs: number; fire: () => void; cancelled: boolean }[] = []
  const published: { deviceId: number; status: TimedRunStatus }[] = []
  const { logger, lines } = recordingLogger()
  const kinds = new Map<number, DeviceKind>([
    [HEATER, { type: DeviceType.Switch, role: DeviceRole.SwitchHeater }],
    [FOUNTAIN, { type: DeviceType.PetFountain, role: null }],
    [PLAIN_SWITCH, { type: DeviceType.Switch, role: null }],
    // device 9 has no switch: the wiring answers null for it (D1097)
  ])
  const quickRuns = new Map<number, number>()
  const reads = { count: 0, fail: false }
  /** The state the devices report, and what a command waits for before it resolves. */
  const reported = new Map<number, boolean | null>(
    Object.entries(options.on ?? {}).map(([id, on]) => [Number(id), on]),
  )
  const gate = { wait: Promise.resolve() }
  const actuation: TimedRunActuation = {
    readOn: async (deviceId) => reported.get(deviceId) ?? null,
    set: async (deviceId, actuator, on) => {
      commands.push({ deviceId, actuator, on })
      await gate.wait
      if (on ? options.failOn === true : options.failOff === true) throw new Error('unreachable')
    },
  }
  const service = new TimedRunService({
    rows: store.api,
    deviceKindOf: async (deviceId) => {
      reads.count += 1
      if (reads.fail) throw new Error('bindings unavailable')
      return kinds.get(deviceId) ?? null
    },
    timedRunDeviceIds: async () => [HEATER, FOUNTAIN],
    actuation,
    quickRuns: {
      read: async (deviceId) => quickRuns.get(deviceId) ?? null,
      write: async (deviceId, duration) => {
        if (duration === null) quickRuns.delete(deviceId)
        else quickRuns.set(deviceId, duration)
      },
    },
    publish: async (deviceId, status) => {
      published.push({ deviceId, status })
    },
    scheduler: {
      schedule: (delayMs, fire) => {
        const entry = { delayMs, fire, cancelled: false }
        timers.push(entry)
        return {
          cancel: () => {
            entry.cancelled = true
          },
        }
      },
    },
    now: () => clock.now,
    settleMs: 0,
    logger,
  })
  const live = () => timers.filter((t) => !t.cancelled)
  return {
    service,
    clock,
    store,
    commands,
    timers,
    live,
    published,
    lines,
    quickRuns,
    kinds,
    reads,
    reported,
    gate,
  }
}

describe('TimedRunService', () => {
  it('runFor persists the deadline, switches on, arms one timer, and the deadline switches off', async () => {
    const h = harness()
    const result = await h.service.runFor({ deviceId: HEATER, duration: 30, unit: 'min' })
    expect(result).toEqual({ ok: true, activeUntil: T0 + 30 * 60_000 })
    expect(h.store.rows.get(HEATER)?.activeUntil).toBe(T0 + 30 * 60_000)
    expect(h.commands).toEqual([{ deviceId: HEATER, actuator: 'switch', on: true }])
    expect(h.live()).toHaveLength(1)
    expect(h.live()[0]?.delayMs).toBe(30 * 60_000)

    h.clock.now = T0 + 30 * 60_000
    h.live()[0]?.fire()
    await h.service.settled()
    expect(h.commands.at(-1)).toEqual({ deviceId: HEATER, actuator: 'switch', on: false })
    expect(h.store.rows.has(HEATER)).toBe(false)
    expect(h.published.at(-1)?.status.activeUntil).toBeNull()
  })

  it('a pet fountain run uses the pump actuator, in seconds', async () => {
    const h = harness()
    const result = await h.service.runFor({ deviceId: FOUNTAIN, duration: 120, unit: 's' })
    expect(result).toEqual({ ok: true, activeUntil: T0 + 120_000 })
    expect(h.commands).toEqual([{ deviceId: FOUNTAIN, actuator: 'pet-fountain', on: true }])
  })

  it('refuses above the type maximum with the typed reason and arms nothing', async () => {
    const h = harness()
    const heater = await h.service.runFor({ deviceId: HEATER, duration: 181, unit: 'min' })
    expect(heater).toEqual({ ok: false, reason: 'over-max', maxSeconds: 180 * 60 })
    const fountain = await h.service.runFor({ deviceId: FOUNTAIN, duration: 301, unit: 's' })
    expect(fountain).toEqual({ ok: false, reason: 'over-max', maxSeconds: 300 })
    expect(h.commands).toEqual([])
    expect(h.store.rows.size).toBe(0)
    expect(h.timers).toHaveLength(0)
  })

  it('refuses a device that has no switch', async () => {
    const h = harness()
    expect(await h.service.runFor({ deviceId: 9, duration: 1, unit: 'min' })).toEqual({
      ok: false,
      reason: 'unsupported-device',
      maxSeconds: null,
    })
    expect(h.commands).toEqual([])
  })

  it('D1097: a plain switch runs for a time, with the default limit; over it is REFUSED, never clamped', async () => {
    const h = harness()
    expect((await h.service.runFor({ deviceId: PLAIN_SWITCH, duration: 20, unit: 'min' })).ok).toBe(
      true,
    )
    expect(h.commands).toEqual([{ deviceId: PLAIN_SWITCH, actuator: 'switch', on: true }])
    const over = await h.service.runFor({
      deviceId: PLAIN_SWITCH,
      duration: 24 * 60 + 1,
      unit: 'min',
    })
    expect(over).toEqual({ ok: false, reason: 'over-max', maxSeconds: 24 * 3600 })
    expect(h.commands).toHaveLength(1)
    expect(await h.service.getOptions({ deviceId: PLAIN_SWITCH })).toEqual({
      unit: 'min',
      maxDuration: 24 * 60,
      defaultDuration: 15,
    })
  })

  it('a failed on command leaves no row and no timer', async () => {
    const h = harness({ failOn: true })
    const result = await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    expect(result).toEqual({ ok: false, reason: 'command-failed', maxSeconds: 180 * 60 })
    expect(h.store.rows.size).toBe(0)
    expect(h.live()).toHaveLength(0)
  })

  it('a second runFor replaces the first deadline', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    await h.service.runFor({ deviceId: HEATER, duration: 20, unit: 'min' })
    expect(h.live()).toHaveLength(1)
    expect(h.store.rows.get(HEATER)?.activeUntil).toBe(T0 + 20 * 60_000)
  })

  it('cancel forgets the deadline AND switches the device off once', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    await h.service.cancel({ deviceId: HEATER })
    expect(h.live()).toHaveLength(0)
    expect(h.store.rows.size).toBe(0)
    expect(h.commands.filter((c) => !c.on)).toEqual([
      { deviceId: HEATER, actuator: 'switch', on: false },
    ])
  })

  it('a double cancel sends exactly one off', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    await h.service.cancel({ deviceId: HEATER })
    await h.service.cancel({ deviceId: HEATER })
    expect(h.commands.filter((c) => !c.on)).toHaveLength(1)
  })

  it('cancel after the run expired sends no second off', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    h.clock.now = T0 + 10 * 60_000
    h.live()[0]?.fire()
    await h.service.settled()
    await h.service.cancel({ deviceId: HEATER })
    expect(h.commands.filter((c) => !c.on)).toHaveLength(1)
  })

  it('a rejected off on cancel is logged with the device tag, not retried, and the row is dropped', async () => {
    const h = harness({ failOff: true })
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    await h.service.cancel({ deviceId: HEATER })
    expect(h.commands.filter((c) => !c.on)).toHaveLength(1)
    expect(h.store.rows.size).toBe(0)
    expect(h.live()).toHaveLength(0)
    const warn = h.lines.find((l) => l.level === 'warn')
    expect(warn?.extras?.tags).toEqual({ deviceId: HEATER })
  })

  it('cancel with nothing armed sends no off', async () => {
    const h = harness()
    await h.service.cancel({ deviceId: HEATER })
    expect(h.commands).toEqual([])
  })

  it('a manual off cancels the pending timer silently', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    h.clock.now = T0 + 5_000
    await h.service.onDeviceState({ deviceId: HEATER, capName: 'switch', slice: { on: false } })
    expect(h.live()).toHaveLength(0)
    expect(h.store.rows.size).toBe(0)
    expect(h.commands.filter((c) => !c.on)).toEqual([])
  })

  it('an on observation does not cancel; a fountain pump stop does', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    await h.service.onDeviceState({ deviceId: HEATER, capName: 'switch', slice: { on: true } })
    expect(h.live()).toHaveLength(1)
    await h.service.runFor({ deviceId: FOUNTAIN, duration: 60, unit: 's' })
    await h.service.onDeviceState({
      deviceId: FOUNTAIN,
      capName: 'pet-fountain',
      slice: { pumpRunning: false },
    })
    expect(h.store.rows.has(FOUNTAIN)).toBe(false)
  })

  it('D1097: a switch that appears after boot has its status published once, on its first state', async () => {
    const h = harness()
    await h.service.reconcile()
    h.published.length = 0
    // no switch bound: nothing to publish, however often it speaks
    await h.service.onDeviceState({ deviceId: 9, capName: 'switch', slice: { on: true } })
    expect(h.published).toEqual([])
    // a switch the boot sweep did not know (grafted later)
    await h.service.onDeviceState({
      deviceId: PLAIN_SWITCH,
      capName: 'switch',
      slice: { on: false },
    })
    await h.service.onDeviceState({
      deviceId: PLAIN_SWITCH,
      capName: 'switch',
      slice: { on: true },
    })
    expect(h.published.map((p) => p.deviceId)).toEqual([PLAIN_SWITCH])
    expect(h.published[0]?.status.quickRun).toEqual({ duration: 15, unit: 'min' })
  })

  it('D49: a failed bindings read during a manual off still cancels the deadline, and is logged with the device', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: PLAIN_SWITCH, duration: 10, unit: 'min' })
    h.reads.fail = true
    await expect(
      h.service.onDeviceState({ deviceId: PLAIN_SWITCH, capName: 'switch', slice: { on: false } }),
    ).resolves.toBeUndefined()
    expect(h.store.rows.has(PLAIN_SWITCH)).toBe(false)
    expect(h.live()).toHaveLength(0)
    const warn = h.lines.find((l) => l.level === 'warn')
    expect(warn?.extras?.tags).toEqual({ deviceId: PLAIN_SWITCH })
  })

  it('D1097: a device found not bound is not asked again until its bindings change; a lost then regained switch is announced again', async () => {
    const h = harness()
    await h.service.reconcile()
    h.published.length = 0
    const speak = () =>
      h.service.onDeviceState({ deviceId: 9, capName: 'switch', slice: { on: true } })
    const before = h.reads.count
    await speak()
    await speak()
    expect(h.reads.count - before).toBe(1)
    h.kinds.set(9, { type: DeviceType.Switch, role: null })
    await speak()
    expect(h.published).toEqual([])
    h.service.bindingsChanged(9)
    await speak()
    expect(h.published.map((p) => p.deviceId)).toEqual([9])
    // lost, then regained
    h.kinds.delete(9)
    h.service.bindingsChanged(9)
    await h.service.onDeviceState({ deviceId: 9, capName: 'switch', slice: { on: true } })
    h.kinds.set(9, { type: DeviceType.Switch, role: null })
    h.service.bindingsChanged(9)
    await speak()
    expect(h.published.map((p) => p.deviceId)).toEqual([9, 9])
  })

  it('restart: a passed deadline switches off exactly once, a future one is re-armed', async () => {
    const h = harness({
      seed: {
        [HEATER]: {
          activeUntil: T0 - 1,
          requestedBy: null,
          requestedAt: T0 - 60_000,
          actuator: 'switch',
        },
        [FOUNTAIN]: {
          activeUntil: T0 + 90_000,
          requestedBy: null,
          requestedAt: T0,
          actuator: 'pet-fountain',
        },
      },
    })
    await h.service.reconcile()
    await h.service.settled()
    expect(h.commands).toEqual([{ deviceId: HEATER, actuator: 'switch', on: false }])
    expect(h.store.rows.has(HEATER)).toBe(false)
    expect(h.live()).toHaveLength(1)
    expect(h.live()[0]?.delayMs).toBe(90_000)
    await h.service.reconcile()
    await h.service.settled()
    expect(h.commands.filter((c) => c.deviceId === HEATER)).toHaveLength(1)
  })

  it('D49: a failed off is logged with the device tag, the row is dropped, and it is not retried', async () => {
    const h = harness({
      failOff: true,
      seed: {
        [HEATER]: {
          activeUntil: T0 - 1,
          requestedBy: null,
          requestedAt: T0 - 1000,
          actuator: 'switch',
        },
      },
    })
    await h.service.reconcile()
    await h.service.settled()
    expect(h.commands).toHaveLength(1)
    const failure = h.lines.find((l) => l.level === 'warn' || l.level === 'error')
    expect(failure?.extras).toMatchObject({ tags: { deviceId: HEATER } })
    expect(h.store.rows.has(HEATER)).toBe(false)
    expect(h.live()).toHaveLength(0)
  })

  it('stop cancels every timer', async () => {
    const h = harness()
    await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
    h.service.stop()
    expect(h.live()).toHaveLength(0)
  })

  describe('the one-tap run of a device', () => {
    it('boot publishes the status of every timed-run device, even with no run row', async () => {
      const h = harness()
      await h.service.reconcile()
      expect(h.published.map((p) => p.deviceId).toSorted()).toEqual([HEATER, FOUNTAIN])
      expect(h.published.find((p) => p.deviceId === HEATER)?.status.quickRun).toEqual({
        duration: 30,
        unit: 'min',
      })
    })

    it('a device that is gone or has no timed run still answers, with no one-tap run', async () => {
      const h = harness()
      expect((await h.service.getStatus({ deviceId: 9 }))?.quickRun).toBeNull()
      expect((await h.service.getStatus({ deviceId: 404 }))?.quickRun).toBeNull()
    })

    it('is the type default until the operator sets one, and the status carries it', async () => {
      const h = harness()
      expect((await h.service.getStatus({ deviceId: HEATER }))?.quickRun).toEqual({
        duration: 30,
        unit: 'min',
      })
      expect((await h.service.getStatus({ deviceId: FOUNTAIN }))?.quickRun).toEqual({
        duration: 60,
        unit: 's',
      })
      await h.service.runFor({ deviceId: HEATER, duration: 10, unit: 'min' })
      expect(h.published.at(-1)?.status.quickRun).toEqual({ duration: 30, unit: 'min' })
    })

    it('a stored duration is what the status says, and is published at once', async () => {
      const h = harness()
      await h.service.setSettings({ deviceId: HEATER, settings: { quickRunDuration: 45 } })
      expect(h.quickRuns.get(HEATER)).toBe(45)
      expect((await h.service.getStatus({ deviceId: HEATER }))?.quickRun).toEqual({
        duration: 45,
        unit: 'min',
      })
      expect(h.published.at(-1)).toMatchObject({
        deviceId: HEATER,
        status: { quickRun: { duration: 45, unit: 'min' } },
      })
    })

    it('REFUSES a duration above the type maximum and keeps what was stored', async () => {
      const h = harness()
      await h.service.setSettings({ deviceId: HEATER, settings: { quickRunDuration: 45 } })
      await expect(
        h.service.setSettings({ deviceId: HEATER, settings: { quickRunDuration: 181 } }),
      ).rejects.toThrow(/maximum/)
      expect(h.quickRuns.get(HEATER)).toBe(45)
    })

    it('null returns to the type default', async () => {
      const h = harness()
      await h.service.setSettings({ deviceId: HEATER, settings: { quickRunDuration: 45 } })
      await h.service.setSettings({ deviceId: HEATER, settings: { quickRunDuration: null } })
      expect(h.quickRuns.has(HEATER)).toBe(false)
      expect((await h.service.getStatus({ deviceId: HEATER }))?.quickRun?.duration).toBe(30)
    })

    it('a type without a timed run has no settings to change', async () => {
      const h = harness()
      await expect(
        h.service.setSettings({ deviceId: 9, settings: { quickRunDuration: 5 } }),
      ).rejects.toThrow(/no timed run/)
    })

    it('getOptions names the unit, the maximum and the default', async () => {
      const h = harness()
      expect(await h.service.getOptions({ deviceId: HEATER })).toEqual({
        unit: 'min',
        maxDuration: 180,
        defaultDuration: 30,
      })
    })
  })

  describe('turnOnFor: on for a time, asked by an automation (D1315)', () => {
    const OFF_AGAIN = { deviceId: HEATER, actuator: 'switch', on: false }
    const ON = { deviceId: HEATER, actuator: 'switch', on: true }
    const fireDue = async (h: ReturnType<typeof harness>, at: number) => {
      h.clock.now = at
      for (const timer of h.live()) timer.fire()
      await h.service.settled()
    }

    it('off: the deadline is stored, the device is turned on, and it goes off when the time is up', async () => {
      const h = harness({ on: { [HEATER]: false } })
      const result = await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(result).toEqual({ outcome: 'turned-on', activeUntil: T0 + 90_000 })
      expect(h.store.rows.get(HEATER)?.activeUntil).toBe(T0 + 90_000)
      expect(h.commands).toEqual([ON])
      await fireDue(h, T0 + 90_000)
      expect(h.commands).toEqual([ON, OFF_AGAIN])
    })

    it('on, turned on by a person: nothing is sent, nothing is armed, it is never turned off', async () => {
      const h = harness({ on: { [HEATER]: true } })
      const result = await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(result).toEqual({ outcome: 'already-on', activeUntil: null })
      expect(h.commands).toEqual([])
      expect(h.store.rows.size).toBe(0)
      expect(h.live()).toHaveLength(0)
    })

    it('on, with an off pending: the time starts again and nothing is sent', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      h.reported.set(HEATER, true)
      h.clock.now = T0 + 60_000
      const result = await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(result).toEqual({ outcome: 'restarted', activeUntil: T0 + 150_000 })
      expect(h.commands).toEqual([ON])
      await fireDue(h, T0 + 90_000)
      expect(h.commands).toEqual([ON])
      await fireDue(h, T0 + 150_000)
      expect(h.commands).toEqual([ON, OFF_AGAIN])
    })

    it('a run a person started from the card is a pending off too', async () => {
      const h = harness({ on: { [HEATER]: true } })
      await h.service.runFor({ deviceId: HEATER, duration: 1, unit: 'min' })
      const result = await h.service.turnOnFor({ deviceId: HEATER, seconds: 600 })
      expect(result).toEqual({ outcome: 'restarted', activeUntil: T0 + 600_000 })
    })

    it('a state nobody can read, with no off pending: it is turned on, goes off in time, and it is said', async () => {
      const h = harness()
      const result = await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(result).toEqual({ outcome: 'turned-on', activeUntil: T0 + 90_000 })
      expect(h.commands).toEqual([ON])
      expect(
        h.lines.some(
          (l) =>
            l.level === 'warn' &&
            l.message.includes('could not be read') &&
            l.extras?.tags?.['deviceId'] === HEATER,
        ),
      ).toBe(true)
      await fireDue(h, T0 + 90_000)
      expect(h.commands).toEqual([ON, OFF_AGAIN])
    })

    it('a state nobody can read, with an off pending: it is turned on and the time starts again', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      h.reported.set(HEATER, null)
      h.clock.now = T0 + 30_000
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(h.commands).toEqual([ON, ON])
      expect(h.store.rows.get(HEATER)?.activeUntil).toBe(T0 + 120_000)
    })

    it('two at the same instant: one command, one deadline, the later one', async () => {
      const h = harness({ on: { [HEATER]: false } })
      const [first, second] = await Promise.all([
        h.service.turnOnFor({ deviceId: HEATER, seconds: 90 }),
        h.service.turnOnFor({ deviceId: HEATER, seconds: 120 }),
      ])
      expect(first.outcome).toBe('turned-on')
      expect(second).toEqual({ outcome: 'restarted', activeUntil: T0 + 120_000 })
      expect(h.commands).toEqual([ON])
      expect(h.store.rows.get(HEATER)?.activeUntil).toBe(T0 + 120_000)
      await fireDue(h, T0 + 120_000)
      expect(h.commands).toEqual([ON, OFF_AGAIN])
    })

    it('the deadline passes while a new event is being taken: the device stays on, the new time holds', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      h.reported.set(HEATER, true)
      h.clock.now = T0 + 90_000
      const again = h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      h.live()[0]?.fire()
      await again
      await h.service.settled()
      expect(h.commands).toEqual([ON])
      expect(h.store.rows.get(HEATER)?.activeUntil).toBe(T0 + 180_000)
      await fireDue(h, T0 + 180_000)
      expect(h.commands).toEqual([ON, OFF_AGAIN])
    })

    it('an event right after our own off, before the device reports it: on again, with its off', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      h.reported.set(HEATER, true)
      await fireDue(h, T0 + 90_000)
      const result = await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(result.outcome).toBe('turned-on')
      expect(h.commands).toEqual([ON, OFF_AGAIN, ON])
      expect(h.store.rows.get(HEATER)?.activeUntil).toBe(T0 + 180_000)
    })

    it('turned on by a person after our off was reported: left alone', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      await fireDue(h, T0 + 90_000)
      const seen = (on: boolean) =>
        h.service.onDeviceState({ deviceId: HEATER, capName: 'switch', slice: { on } })
      await seen(false)
      await seen(true)
      h.reported.set(HEATER, true)
      expect((await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })).outcome).toBe(
        'already-on',
      )
    })

    it('turned off and on again by a person within one run: it is theirs, and stays on', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      const seen = async (on: boolean, at: number) => {
        h.clock.now = at
        h.reported.set(HEATER, on)
        await h.service.onDeviceState({ deviceId: HEATER, capName: 'switch', slice: { on } })
      }
      await seen(true, T0 + 1_000)
      await seen(false, T0 + 30_000)
      await seen(true, T0 + 40_000)
      expect(h.store.rows.size).toBe(0)
      const next = await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(next.outcome).toBe('already-on')
      await fireDue(h, T0 + 90_000)
      await fireDue(h, T0 + 200_000)
      expect(h.commands).toEqual([ON])
    })

    it('a failed on leaves no deadline and fails the call', async () => {
      const h = harness({ on: { [HEATER]: false }, failOn: true })
      await expect(h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })).rejects.toThrow(
        /did not turn on/,
      )
      expect(h.store.rows.size).toBe(0)
      expect(h.live()).toHaveLength(0)
    })

    it('a time over the maximum of the device is cut to it and logged', async () => {
      const h = harness({ on: { [FOUNTAIN]: false } })
      const result = await h.service.turnOnFor({ deviceId: FOUNTAIN, seconds: 3600 })
      expect(result.activeUntil).toBe(T0 + 300_000)
      expect(h.commands).toEqual([{ deviceId: FOUNTAIN, actuator: 'pet-fountain', on: true }])
      expect(
        h.lines.some((l) => l.level === 'warn' && l.extras?.tags?.['deviceId'] === FOUNTAIN),
      ).toBe(true)
    })

    it('a device with nothing to turn on is refused', async () => {
      const h = harness()
      await expect(h.service.turnOnFor({ deviceId: 9, seconds: 90 })).rejects.toThrow(
        /cannot be turned on for a time/,
      )
      expect(h.commands).toEqual([])
    })

    it('after a restart, before the stored deadlines are read back: the pending off is still ours', async () => {
      const row: TimedRunRowBody = {
        activeUntil: T0 + 10_000,
        requestedBy: null,
        requestedAt: T0 - 1,
        actuator: 'switch',
      }
      const h = harness({ on: { [HEATER]: true }, seed: { [HEATER]: row } })
      const result = await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(result).toEqual({ outcome: 'restarted', activeUntil: T0 + 90_000 })
      await h.service.reconcile()
      await fireDue(h, T0 + 10_000)
      expect(h.commands).toEqual([])
      await fireDue(h, T0 + 90_000)
      expect(h.commands).toEqual([OFF_AGAIN])
    })

    it('a command that never answers does not lock the device: Stop goes through after a bounded wait', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 600 })
      h.reported.set(HEATER, null)
      h.gate.wait = new Promise(() => undefined)
      void h.service.turnOnFor({ deviceId: HEATER, seconds: 600 })
      await new Promise((resolve) => setImmediate(resolve))
      h.gate.wait = Promise.resolve()
      const stopped = h.service.cancel({ deviceId: HEATER })
      const guard = h.live().find((t) => t.delayMs < 60_000)
      guard?.fire()
      await stopped
      expect(h.commands.at(-1)).toEqual(OFF_AGAIN)
      expect(h.store.rows.size).toBe(0)
    })
  })

  describe('releaseOff: an area takes the pending off over (D1315)', () => {
    const row = (activeUntil: number): TimedRunRowBody => ({
      activeUntil,
      requestedBy: null,
      requestedAt: T0 - 1,
      actuator: 'switch',
    })
    const released = (h: ReturnType<typeof harness>) => h.service.releaseOff({ deviceId: HEATER })
    const later = async (h: ReturnType<typeof harness>) => {
      h.clock.now = T0 + 3_600_000
      for (const timer of h.live()) timer.fire()
      await h.service.settled()
    }

    it('the deadline is forgotten and nothing is sent, then or later', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      expect(await released(h)).toEqual({ released: true })
      expect(h.store.rows.size).toBe(0)
      expect(h.published.at(-1)?.status.activeUntil).toBeNull()
      await later(h)
      expect(h.commands).toEqual([{ deviceId: HEATER, actuator: 'switch', on: true }])
    })

    it('with nothing pending says so', async () => {
      const h = harness()
      expect(await released(h)).toEqual({ released: false })
    })

    it('a hub restarted after it has no off left to send', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      await released(h)
      const again = harness({ seed: Object.fromEntries(h.store.rows) })
      again.clock.now = T0 + 3_600_000
      await again.service.reconcile()
      await again.service.settled()
      expect(again.commands).toEqual([])
    })

    describe('the status tells an area that an off is owed', () => {
      const until = async (h: ReturnType<typeof harness>) =>
        (await h.service.getStatus({ deviceId: HEATER }))?.activeUntil

      it('while an off that is due has not reached the device', async () => {
        const h = harness({ on: { [HEATER]: false } })
        await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
        let arrive: () => void = () => undefined
        h.gate.wait = new Promise<void>((resolve) => {
          arrive = resolve
        })
        h.clock.now = T0 + 90_000
        for (const timer of h.live()) timer.fire()
        expect(await until(h)).toBe(T0 + 90_000)
        arrive()
        await h.service.settled()
        expect(await until(h)).toBeNull()
      })

      it('after a start, before the stored deadlines were read back', async () => {
        const h = harness({ seed: { [HEATER]: row(T0 + 10_000) } })
        expect(await until(h)).toBe(T0 + 10_000)
        await released(h)
        expect(await until(h)).toBeNull()
      })

      it('a stored deadline that cannot be read is an error, never "nothing pending"', async () => {
        const h = harness({ seed: { [HEATER]: row(T0 + 10_000) } })
        Object.assign(h.store.api, {
          get: async () => {
            throw new Error('the disk is busy')
          },
        })
        await expect(until(h)).rejects.toThrow('the disk is busy')
      })
    })

    it('a hub restarted BEFORE it: the stored deadline is found, and is not armed by the late read', async () => {
      const h = harness({ seed: { [HEATER]: row(T0 + 10_000) } })
      const all = h.store.api.all
      let read: () => void = () => undefined
      const wait = new Promise<void>((resolve) => {
        read = resolve
      })
      Object.assign(h.store.api, {
        all: async () => {
          const rows = await all()
          await wait
          return rows
        },
      })
      const reading = h.service.reconcile()
      expect(await released(h)).toEqual({ released: true })
      read()
      await reading
      await later(h)
      expect(h.commands).toEqual([])
    })

    it('a deadline that cannot be dropped fails the call and stays pending', async () => {
      const h = harness({ on: { [HEATER]: false } })
      await h.service.turnOnFor({ deviceId: HEATER, seconds: 90 })
      const remove = h.store.api.remove
      Object.assign(h.store.api, {
        remove: async () => {
          throw new Error('the disk is full')
        },
      })
      await expect(released(h)).rejects.toThrow('the disk is full')
      Object.assign(h.store.api, { remove })
      await later(h)
      expect(h.commands.at(-1)).toEqual({ deviceId: HEATER, actuator: 'switch', on: false })
    })
  })
})
