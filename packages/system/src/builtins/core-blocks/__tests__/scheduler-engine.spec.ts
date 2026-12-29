import {
  type NarrowActionStep,
  type AutomationWhen,
  type SchedulerInput,
  type SchedulerPoint,
  type SchedulerProfile,
  DeviceType,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ALL_DAYS, at, harness } from './scheduler-support.js'
import { SERVICE_FIRST_ANSWER_MS } from '../scheduler/scheduler-services.js'
import type { StepConditionDoor } from '../step-condition-door.js'

function turn(on: boolean, target: number | 'domain'): NarrowActionStep {
  return {
    kind: 'command',
    target: target === 'domain' ? { kind: 'domain' } : { kind: 'devices', ids: [target] },
    actionId: on ? 'switch.on' : 'switch.off',
    args: { on },
  }
}

function point(
  id: string,
  hh: number,
  mm: number,
  mode: SchedulerPoint['mode'],
  steps: NarrowActionStep[] = [],
  extra: Partial<SchedulerPoint> = {},
): SchedulerPoint {
  return { id, at: { kind: 'clock', hh, mm }, mode, steps, ...extra }
}

function profile(
  points: SchedulerPoint[],
  extra: Partial<SchedulerProfile> = {},
): SchedulerProfile {
  return {
    id: 'p1',
    name: 'P',
    enabled: true,
    days: [...ALL_DAYS],
    points,
    ...extra,
  }
}

function scheduler(
  profiles: SchedulerProfile[],
  extra: Partial<SchedulerInput> = {},
): SchedulerInput {
  return {
    name: 'S',
    enabled: true,
    priority: 0,
    maxLateMs: 600_000,
    profiles,
    ...extra,
  }
}

// 2026-03-10 is a Tuesday, Rome is UTC+1 that day: 07:00 local = 06:00Z.
const MIDNIGHT = at('2026-03-09T23:00:00Z')
const h = (hh: number, mm = 0): number => MIDNIGHT + (hh * 60 + mm) * 60_000

describe('scheduler engine — device templates (D1021)', () => {
  it('renders a templated step arg through the door, with no per-caller restriction', async () => {
    const seen: Array<readonly number[] | undefined> = []
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }],
      templates: {
        render: async (sources, allowed) => {
          seen.push(allowed)
          return sources.map(() => ({
            ok: true as const,
            text: 'Warm 21.5',
            trace: [],
          }))
        },
        check: async () => [],
      },
    })
    const step: NarrowActionStep = {
      kind: 'command',
      target: { kind: 'devices', ids: [1] },
      actionId: 'cover.position',
      args: { position: '{{ stufa.temperature }}' },
    }
    const id = await w.create(scheduler([profile([point('a', 8, 0, 'edge', [step])])]))
    await w.engine.start()
    await w.advanceTo(h(9))
    expect(w.calls.map((c) => c.args)).toEqual([{ position: 'Warm 21.5' }])
    expect(seen).toEqual([undefined])
    expect(w.outcomes(id)).toEqual(['done'])
  })
})

describe('scheduler engine — a conditional step (#472)', () => {
  it('a false if runs the else step, read through the door with no per-caller restriction', async () => {
    const built: Array<readonly number[] | undefined> = []
    const conditions: StepConditionDoor = (readable) => {
      built.push(readable)
      return async () => ({ result: 'false', reason: 'not on' })
    }
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }],
      conditions,
    })
    const step: NarrowActionStep = {
      kind: 'command',
      target: { kind: 'devices', ids: [1] },
      actionId: 'cover.position',
      args: { position: 'then' },
      if: {
        kind: 'device-is',
        deviceId: 1,
        cap: 'switch',
        fieldPath: 'on',
        operator: 'eq',
        value: true,
      },
      else: [
        {
          kind: 'command',
          target: { kind: 'devices', ids: [1] },
          actionId: 'cover.position',
          args: { position: 'else' },
        },
      ],
    }
    const id = await w.create(scheduler([profile([point('a', 8, 0, 'edge', [step])])]))
    await w.engine.start()
    await w.advanceTo(h(9))
    expect(w.calls.map((c) => c.args)).toEqual([{ position: 'else' }])
    expect(built).toEqual([undefined])
    expect(w.outcomes(id)).toEqual(['done'])
  })
})

describe('scheduler engine — an unreadable step condition (#472)', () => {
  it('runs neither side and logs the skipped step with the device tag', async () => {
    const conditions: StepConditionDoor = () => async () => ({
      result: 'unknown',
      reason: 'no reading',
    })
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }],
      conditions,
    })
    const step: NarrowActionStep = {
      kind: 'command',
      target: { kind: 'devices', ids: [1] },
      actionId: 'cover.position',
      args: { position: 'then' },
      if: {
        kind: 'device-is',
        deviceId: 1,
        cap: 'switch',
        fieldPath: 'on',
        operator: 'eq',
        value: true,
      },
      else: [
        {
          kind: 'command',
          target: { kind: 'devices', ids: [1] },
          actionId: 'cover.position',
          args: { position: 'else' },
        },
      ],
    }
    await w.create(scheduler([profile([point('a', 8, 0, 'edge', [step])])]))
    await w.engine.start()
    await w.advanceTo(h(9))
    expect(w.calls).toEqual([])
    const line = w.logs.lines.find(
      (l) => l.level === 'warn' && l.message.includes('condition could not be read'),
    )
    expect(line?.extras?.tags).toEqual({ deviceId: 1 })
  })
})

describe('scheduler engine — edges and the queue', () => {
  it('states which scheduler asked for the device call (D1022)', async () => {
    const w = await harness({ start: MIDNIGHT, devices: [{ id: 1 }] })
    const id = await w.create(scheduler([profile([point('a', 8, 0, 'edge', [turn(true, 1)])])]))
    await w.engine.start()
    await w.advanceTo(h(9))
    expect(w.calls.map((c) => c.origin)).toEqual([{ kind: 'scheduler', schedulerId: id }])
  })

  it('runs an edge at its time, on ONE timer across schedulers, in time order', async () => {
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }, { id: 2 }],
    })
    await w.create(scheduler([profile([point('a', 8, 0, 'edge', [turn(true, 1)])])]))
    await w.create(scheduler([profile([point('b', 7, 0, 'edge', [turn(true, 2)])])]))
    await w.engine.start()
    expect(w.clock.timers.size).toBe(1)
    await w.advanceTo(h(9))
    expect(w.calls.map((c) => c.deviceId)).toEqual([2, 1])
    expect(w.clock.timers.size).toBeLessThanOrEqual(1)
    expect(w.outcomes()).toEqual(['done', 'done'])
  })

  it('keeps wall-clock time across the DST gap in Europe/Rome', async () => {
    // 2026-03-29: 02:00 -> 03:00. A 02:30 point does not exist; it runs at 03:00 local = 01:00Z.
    const start = at('2026-03-28T23:00:00Z')
    const w = await harness({ start, devices: [{ id: 1 }] })
    await w.create(scheduler([profile([point('a', 2, 30, 'edge', [turn(true, 1)])])]))
    await w.engine.start()
    await w.advanceTo(at('2026-03-29T00:59:00Z'))
    expect(w.calls).toHaveLength(0)
    await w.advanceTo(at('2026-03-29T01:05:00Z'))
    expect(w.calls).toHaveLength(1)
    // And the next day it is 02:30 CEST = 00:30Z again.
    await w.advanceTo(at('2026-03-30T00:40:00Z'))
    expect(w.calls).toHaveLength(2)
  })

  it('the first profile in list order wins when two match today', async () => {
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }, { id: 2 }],
    })
    await w.create(
      scheduler([
        profile([point('a', 8, 0, 'edge', [turn(true, 1)])], { id: 'first' }),
        profile([point('b', 8, 0, 'edge', [turn(true, 2)])], { id: 'second' }),
      ]),
    )
    await w.engine.start()
    await w.advanceTo(h(9))
    expect(w.calls.map((c) => c.deviceId)).toEqual([1])
  })

  it('skips a disabled first profile and uses the next one', async () => {
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }, { id: 2 }],
    })
    await w.create(
      scheduler([
        profile([point('a', 8, 0, 'edge', [turn(true, 1)])], {
          id: 'first',
          enabled: false,
        }),
        profile([point('b', 8, 0, 'edge', [turn(true, 2)])], { id: 'second' }),
      ]),
    )
    await w.engine.start()
    await w.advanceTo(h(9))
    expect(w.calls.map((c) => c.deviceId)).toEqual([2])
  })

  it('an activeWhen that is false skips the edge as inactive, and true runs it', async () => {
    const seed = new Map([['9|switch', { on: false }]])
    const w = await harness({ start: MIDNIGHT, devices: [{ id: 1 }], seed })
    const when: AutomationWhen = {
      kind: 'device-is',
      deviceId: 9,
      cap: 'switch',
      fieldPath: 'on',
      operator: 'eq',
      value: true,
    }
    await w.create(
      scheduler(
        [
          profile([
            point('a', 8, 0, 'edge', [turn(true, 1)]),
            point('b', 10, 0, 'edge', [turn(false, 1)]),
          ]),
        ],
        {
          activeWhen: when,
        },
      ),
    )
    await w.engine.start()
    await w.advanceTo(h(8, 30))
    expect(w.outcomes()).toEqual(['inactive'])
    expect(w.calls).toHaveLength(0)
    await w.manual(9, 'switch', { on: true })
    await w.advanceTo(h(10, 30))
    expect(w.outcomes()).toEqual(['inactive', 'done'])
    expect(w.calls).toHaveLength(1)
  })

  it('a point whose conditions are false records condition-false and acts on nothing', async () => {
    const seed = new Map([['9|switch', { on: false }]])
    const w = await harness({ start: MIDNIGHT, devices: [{ id: 1 }], seed })
    const conditions: AutomationWhen = {
      kind: 'device-is',
      deviceId: 9,
      cap: 'switch',
      fieldPath: 'on',
      operator: 'eq',
      value: true,
    }
    await w.create(
      scheduler([profile([point('a', 8, 0, 'edge', [turn(true, 1)], { conditions })])]),
    )
    await w.engine.start()
    await w.advanceTo(h(9))
    expect(w.outcomes()).toEqual(['condition-false'])
    expect(w.calls).toHaveLength(0)
  })

  it('a NOT over a state nobody read is not known: the point does not act, and says so (D1287)', async () => {
    const unread: AutomationWhen = {
      kind: 'not',
      child: {
        kind: 'device-is',
        deviceId: 9,
        cap: 'switch',
        fieldPath: 'on',
        operator: 'eq',
        value: true,
      },
    }
    const w = await harness({ start: MIDNIGHT, devices: [{ id: 1 }] })
    await w.create(
      scheduler([profile([point('a', 8, 0, 'edge', [turn(true, 1)], { conditions: unread })])]),
    )
    const gated = await w.create({
      ...scheduler([profile([point('b', 9, 0, 'edge', [turn(true, 1)])])]),
      activeWhen: unread,
    })
    await w.engine.start()
    await w.advanceTo(h(10))
    expect(w.calls).toHaveLength(0)
    expect(w.outcomes(gated)).toEqual(['inactive'])
    expect(w.seen.map((s) => s.trace.trigger.reason)).toEqual([
      'skipped — the point conditions are not known',
      'skipped — the scheduler is not active (its condition is not known)',
    ])
    await w.manual(9, 'switch', { on: false })
    await w.advanceTo(h(32, 30))
    expect(w.calls).toHaveLength(1)
  })

  it('catches up an edge missed during downtime when it is under maxLateMs', async () => {
    const w = await harness({ start: MIDNIGHT, devices: [{ id: 1 }] })
    await w.create(
      scheduler([profile([point('a', 8, 0, 'edge', [turn(true, 1)])])], {
        maxLateMs: 600_000,
      }),
    )
    await w.clock.advanceTo(h(8, 5), async () => undefined) // hub down 00:00..08:05
    await w.engine.start()
    await w.settle()
    expect(w.outcomes()).toEqual(['done'])
    expect(w.calls).toHaveLength(1)
  })

  it('records missed, and does not act, when the edge is over maxLateMs late', async () => {
    const w = await harness({ start: MIDNIGHT, devices: [{ id: 1 }] })
    await w.create(
      scheduler([profile([point('a', 8, 0, 'edge', [turn(true, 1)])])], {
        maxLateMs: 600_000,
      }),
    )
    await w.clock.advanceTo(h(8, 30), async () => undefined)
    await w.engine.start()
    await w.settle()
    expect(w.outcomes()).toEqual(['missed'])
    expect(w.calls).toHaveLength(0)
  })

  it('resolves a domain target at run time: a device added since is included', async () => {
    const w = await harness({ start: MIDNIGHT, devices: [{ id: 1 }] })
    await w.create(scheduler([profile([point('a', 8, 0, 'edge', [turn(true, 'domain')])])]))
    await w.engine.start()
    w.devices.push({
      id: 2,
      type: DeviceType.Switch,
      location: null,
      areaId: null,
      disabled: false,
    })
    w.engine.invalidateTargets()
    await w.advanceTo(h(9))
    expect(w.calls.map((c) => c.deviceId).sort()).toEqual([1, 2])
  })
})

describe('scheduler engine — holds', () => {
  const hold = (extra: Partial<SchedulerPoint> = {}): SchedulerProfile =>
    profile([point('on', 8, 0, 'hold', [turn(true, 1)], extra), point('end', 10, 0, 'release')])

  it('applies the hold when its window opens and ends it at the release without reversing', async () => {
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    await w.create(scheduler([hold()]))
    await w.engine.start()
    await w.advanceTo(h(8, 1))
    expect(w.calls).toHaveLength(1)
    expect(w.engine.status()[0]?.hold?.targets[0]?.status).toBe('held')
    await w.advanceTo(h(10, 1))
    expect(w.calls).toHaveLength(1)
    expect(w.engine.status()[0]?.hold).toBeNull()
  })

  it('reconciles to the current window on start (a hub restarted inside the window)', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    await w.create(scheduler([hold()]))
    await w.engine.start()
    await w.settle()
    expect(w.calls).toHaveLength(1)
  })

  it('re-applies on drift, bounded by maxHoldAttempts, then gives up', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
      settleMs: 1_000,
    })
    w.ignoreWrites.value = true
    await w.create(scheduler([hold({ maxHoldAttempts: 2 })]))
    await w.engine.start()
    await w.advanceTo(h(9, 30))
    expect(w.calls).toHaveLength(3) // the first apply + 2 re-applications
    expect(w.engine.status()[0]?.hold?.targets[0]?.status).toBe('gave-up')
    expect(w.outcomes()).toContain('gave-up')
    await w.advanceTo(h(9, 50))
    expect(w.calls).toHaveLength(3)
  })

  it('respects a manual change by default', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    await w.create(scheduler([hold()]))
    await w.engine.start()
    await w.settle()
    expect(w.calls).toHaveLength(1)
    await w.manual(1, 'switch', { on: false })
    await w.advanceTo(h(9, 30))
    expect(w.calls).toHaveLength(1)
    expect(w.engine.status()[0]?.hold?.targets[0]?.status).toBe('suspended-manual')
    expect(w.outcomes()).toContain('suspended-manual')
  })

  it('reasserts after graceMs when asked to', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    await w.create(scheduler([hold({ override: { mode: 'reassert', graceMs: 5 * 60_000 } })]))
    await w.engine.start()
    await w.settle()
    await w.manual(1, 'switch', { on: false })
    await w.advanceTo(h(9, 3))
    expect(w.calls).toHaveLength(1)
    await w.advanceTo(h(9, 7))
    expect(w.calls).toHaveLength(2)
  })

  it('does not treat its own write as a manual change', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    await w.create(scheduler([hold()]))
    await w.engine.start()
    await w.settle()
    await w.advanceTo(h(9, 30))
    expect(w.engine.status()[0]?.hold?.targets[0]?.status).toBe('held')
    expect(w.outcomes()).not.toContain('suspended-manual')
  })

  it('suspends a hold while activeWhen is false, without reversing it', async () => {
    const seed = new Map<string, Record<string, unknown>>([
      ['1|switch', { on: false }],
      ['9|switch', { on: true }],
    ])
    const w = await harness({ start: h(9), devices: [{ id: 1 }], seed })
    const activeWhen: AutomationWhen = {
      kind: 'device-is',
      deviceId: 9,
      cap: 'switch',
      fieldPath: 'on',
      operator: 'eq',
      value: true,
    }
    await w.create(scheduler([hold()], { activeWhen }))
    await w.engine.start()
    await w.settle()
    expect(w.calls).toHaveLength(1)
    await w.manual(9, 'switch', { on: false })
    expect(w.engine.status()[0]?.hold?.suspendedInactive).toBe(true)
    expect(w.calls).toHaveLength(1)
  })

  it('a time-is activeWhen wakes the hold AT its boundaries, with no device event', async () => {
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    const activeWhen: AutomationWhen = {
      kind: 'time-is',
      between: {
        from: { kind: 'clock', hh: 8, mm: 30 },
        to: { kind: 'clock', hh: 9, mm: 30 },
      },
    }
    await w.create(scheduler([hold()], { activeWhen }))
    await w.engine.start()
    await w.advanceTo(h(8, 1))
    expect(w.calls).toHaveLength(0)
    await w.advanceTo(h(8, 31))
    expect(w.calls).toHaveLength(1)
    expect(w.engine.status()[0]?.hold?.suspendedInactive).toBe(false)
    await w.advanceTo(h(9, 31))
    expect(w.engine.status()[0]?.hold?.suspendedInactive).toBe(true)
    expect(w.calls).toHaveLength(1)
  })

  it('a hold gated on a service value wakes when the service changes, and at the time it gave', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    const activeWhen: AutomationWhen = {
      kind: 'service-is',
      ref: { service: 'weather', item: 'home', value: 'rain.chance' },
      operator: 'lt',
      value: 50,
    }
    await w.create(scheduler([hold()], { activeWhen }))
    await w.engine.start()
    await w.settle()
    expect(w.calls).toHaveLength(0) // not known: the hold does not act
    w.service.value = 10
    w.engine.onServiceChanged({ service: 'calendars', item: null })
    await w.settle()
    expect(w.service.reads).toBe(1)
    w.engine.onServiceChanged({ service: 'weather', item: 'home' })
    await w.settle()
    expect(w.calls).toHaveLength(1)
    w.service.value = 90 // and no event says so
    await w.advanceTo(h(9, 4))
    expect(w.engine.status()[0]?.hold?.suspendedInactive).toBe(false)
    await w.advanceTo(h(9, 6))
    expect(w.engine.status()[0]?.hold?.suspendedInactive).toBe(true)
  })

  it('a hold gated on the HOLIDAY wakes when the modes change, with no clock boundary (planning#1137)', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    w.modes.value = { season: 'summer', holiday: false, nextChangeAtMs: null }
    const activeWhen: AutomationWhen = { kind: 'time-is', modes: { holiday: true } }
    await w.create(scheduler([hold()], { activeWhen }))
    await w.engine.start()
    await w.settle()
    expect(w.calls).toHaveLength(0)
    // the authority announces the change; the engine re-reads it on reload
    w.modes.value = { season: 'summer', holiday: true, nextChangeAtMs: null }
    await w.engine.reload()
    await w.settle()
    expect(w.calls).toHaveLength(1)
    w.modes.value = { season: 'summer', holiday: false, nextChangeAtMs: null }
    await w.engine.reload()
    await w.settle()
    expect(w.engine.status()[0]?.hold?.suspendedInactive).toBe(true)
  })

  it('a hold naming a mode nobody answered stays inactive (never guessed)', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    const activeWhen: AutomationWhen = { kind: 'time-is', modes: { holiday: false } }
    await w.create(scheduler([hold()], { activeWhen }))
    await w.engine.start()
    await w.settle()
    expect(w.calls).toHaveLength(0)
  })

  it('the higher priority holds a device; the lower is overridden', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    const lowId = await w.create(
      scheduler(
        [profile([point('on', 8, 0, 'hold', [turn(true, 1)]), point('end', 10, 0, 'release')])],
        { priority: 1 },
      ),
    )
    const highId = await w.create(
      scheduler(
        [profile([point('off', 8, 0, 'hold', [turn(false, 1)]), point('end', 10, 0, 'release')])],
        { priority: 5 },
      ),
    )
    await w.engine.start()
    await w.settle()
    expect(w.slices.get('1|switch')).toEqual({ on: false })
    expect(w.outcomes(lowId)).toContain('overridden')
    expect(w.outcomes(highId)).toContain('held')
  })

  it('a timed "Turn on" is refused by a higher hold that keeps the device off', async () => {
    const w = await harness({
      start: h(9),
      devices: [{ id: 1 }],
      seed: new Map([['1|switch', { on: false }]]),
    })
    const timed: NarrowActionStep = {
      kind: 'command',
      target: { kind: 'devices', ids: [1] },
      actionId: 'switch.on',
      onFor: { seconds: 60 },
    }
    const lowId = await w.create(
      scheduler([profile([point('on', 9, 5, 'edge', [timed])])], { priority: 1 }),
    )
    await w.create(
      scheduler(
        [profile([point('off', 8, 0, 'hold', [turn(false, 1)]), point('end', 10, 0, 'release')])],
        { priority: 5 },
      ),
    )
    await w.engine.start()
    await w.advanceTo(h(9, 6))
    expect(w.outcomes(lowId)).toEqual(['overridden'])
    expect(w.calls.filter((c) => c.cap === 'timed-run')).toEqual([])
  })
})

describe('scheduler engine — a service that is slow, or does not answer (planning#1662)', () => {
  const DRY: AutomationWhen = {
    kind: 'service-is',
    ref: { service: 'weather', item: 'home', value: 'rain.chance' },
    operator: 'lt',
    value: 50,
  }
  const rain = { service: 'weather', item: 'home' }
  /** 8:00 whatever the weather (device 1); 8:00 only when it is dry (device 2). */
  const points = [
    point('any', 8, 0, 'edge', [turn(true, 1)]),
    point('dry', 8, 0, 'edge', [turn(true, 2)], { conditions: DRY }),
  ]
  /** The one that waits comes first. */
  const inOrder = [
    point('dry', 8, 0, 'edge', [turn(true, 2)], { conditions: DRY }),
    point('any', 8, 1, 'edge', [turn(true, 1)]),
  ]
  const BEFORE = h(8) - 1_000
  const world = (start = BEFORE) => harness({ start, devices: [{ id: 1 }, { id: 2 }] })
  /** Nothing answers until `open()` is called. */
  function stall(service: { gate: Promise<void> }): () => void {
    let open = (): void => undefined
    service.gate = new Promise((resolve) => (open = resolve))
    return () => open()
  }
  const switched = (w: { calls: readonly { deviceId: number }[] }) =>
    w.calls.map(({ deviceId }) => deviceId)

  it('holds back nothing that does not name it, and what does waits for its first answer', async () => {
    const w = await world()
    w.service.value = 10
    const open = stall(w.service)
    const other = await w.create(scheduler([profile([points[0]!])]))
    const id = await w.create(scheduler([profile([points[1]!])]))
    expect(await w.engine.start()).toBe(true)
    await w.advanceTo(h(8) + 5_000)
    expect(switched(w)).toEqual([1])
    expect(w.outcomes(other)).toEqual(['done'])
    expect(w.outcomes(id)).toEqual([])
    open()
    await w.settle()
    expect(switched(w)).toEqual([1, 2])
    expect(w.outcomes(id)).toEqual(['done'])
    await w.advanceTo(h(24 + 8, 1))
    expect(switched(w)).toEqual([1, 2, 1, 2])
  })

  it('a later point of the same scheduler waits behind it, and each runs once', async () => {
    for (const again of ['reload', 'edit'] as const) {
      const w = await world(h(8) - 1_000)
      w.service.value = 10
      const open = stall(w.service)
      const id = await w.create(scheduler([profile(points)]))
      await w.engine.start()
      await w.advanceTo(h(8) + 5_000)
      expect(switched(w)).toEqual([])
      expect(await w.store.processedUntil(id)).toBe(BEFORE)
      if (again === 'edit') await w.store.update(id, scheduler([profile(points)]))
      await w.engine.reload()
      open()
      await w.settle()
      expect(switched(w).toSorted()).toEqual([1, 2])
      // an edit put the stamp at its own moment: the points that waited do not take it back
      const stamp = again === 'edit' ? h(8) + 5_000 : h(8)
      expect(await w.store.processedUntil(id)).toBe(stamp)
      await w.engine.reload()
      await w.advanceTo(h(8, 5))
      expect(switched(w).toSorted()).toEqual([1, 2])
      w.engine.dispose()
    }
  })

  it('a point that waits when the hub stops runs after the start, and nothing runs twice', async () => {
    for (const waiting of [points, inOrder]) {
      const w = await world()
      stall(w.service)
      await w.create(scheduler([profile(waiting)]))
      // both are due already when it starts
      await w.advanceTo(h(8, 2))
      await w.engine.start()
      await w.settle()
      expect(switched(w)).toEqual([])
      w.engine.dispose()
      const next = w.restarted()
      w.service.gate = Promise.resolve()
      w.service.value = 10
      await next.start()
      await w.advanceTo(h(8, 5))
      expect(switched(w).toSorted()).toEqual([1, 2])
      next.dispose()
    }
  })

  it('a door that never answers is waited for ten seconds, and the point says why it did not run', async () => {
    const w = await world()
    stall(w.service)
    const id = await w.create(scheduler([profile(points)]))
    await w.engine.start()
    await w.advanceTo(BEFORE + SERVICE_FIRST_ANSWER_MS - 1)
    // reading the schedulers again, or a change, does not start the wait again
    await w.engine.reload()
    w.engine.onServiceChanged(rain)
    await w.settle()
    expect(w.outcomes(id)).toEqual([])
    await w.advanceTo(BEFORE + SERVICE_FIRST_ANSWER_MS)
    expect(switched(w)).toEqual([1])
    expect(w.seen.map(({ outcome, trace }) => [outcome, trace.trigger.reason])).toEqual([
      ['done', 'ran'],
      ['condition-false', 'skipped — the point conditions are not known'],
    ])
  })

  it('a read that fails while the service keeps changing is waited for no longer', async () => {
    const w = await world()
    w.service.down = true
    const id = await w.create(scheduler([profile(points)]))
    let changing = true
    // every read is overtaken by a change before it fails
    w.service.onRead = () => {
      if (changing && w.service.reads < 500) w.engine.onServiceChanged(rain)
    }
    await w.engine.start()
    await w.advanceTo(BEFORE + SERVICE_FIRST_ANSWER_MS)
    expect(w.outcomes(id).toSorted()).toEqual(['condition-false', 'done'])
    changing = false
    await w.settle()
  })

  it('a hold that names no service starts on time behind a point that waits', async () => {
    const w = await world()
    stall(w.service)
    await w.create(
      scheduler([
        profile([
          point('dry', 8, 0, 'edge', [turn(true, 2)], { conditions: DRY }),
          point('on', 8, 0, 'hold', [turn(true, 1)]),
          point('end', 9, 0, 'release'),
        ]),
      ]),
    )
    await w.engine.start()
    await w.advanceTo(h(8) + 5_000)
    expect(switched(w)).toEqual([1])
  })

  it('once it has answered, a point is judged on what is held and waits for no read', async () => {
    const w = await world(MIDNIGHT)
    w.service.value = 10
    await w.create(scheduler([profile(points)]))
    await w.engine.start()
    await w.settle()
    stall(w.service)
    w.engine.onServiceChanged(rain)
    await w.advanceTo(h(0, 5))
    // too old to be believed after a while, and then not known
    await w.engine.reload()
    await w.settle()
    expect(w.service.reads).toBe(2)
    await w.advanceTo(h(8, 1))
    expect(switched(w)).toEqual([1])
    expect(w.outcomes()).toEqual(['done', 'condition-false'])
  })

  it('changes that come while a read is out cost one more read, not one each', async () => {
    const w = await world()
    w.service.value = 90
    await w.create(scheduler([profile(points)]))
    await w.engine.start()
    await w.settle()
    expect(w.service.reads).toBe(1)
    const open = stall(w.service)
    for (let i = 0; i < 5; i += 1) w.engine.onServiceChanged(rain)
    await w.settle()
    expect(w.service.reads).toBe(2)
    w.service.value = 10
    open()
    await w.settle()
    expect(w.service.reads).toBe(3)
  })

  it('one that cannot be asked leaves its points not known, and is asked again', async () => {
    const w = await world(h(7, 59))
    w.service.down = true
    await w.create(scheduler([profile(points)]))
    await w.engine.start()
    await w.settle()
    await w.advanceTo(h(8, 1))
    expect(switched(w)).toEqual([1])
    expect(w.outcomes().toSorted()).toEqual(['condition-false', 'done'])
    expect(w.service.reads).toBeGreaterThan(1)
    w.service.down = false
    w.service.value = 10
    await w.advanceTo(h(24 + 8, 1))
    expect(switched(w).toSorted()).toEqual([1, 1, 2])
    expect(w.logs.lines.filter(({ level }) => level === 'error')).toEqual([])
  })

  it('a point that waits runs once, also when the schedulers are read again meanwhile', async () => {
    const w = await world()
    w.service.value = 10
    const open = stall(w.service)
    await w.create(scheduler([profile(points)]))
    await w.engine.start()
    await w.advanceTo(h(8) + 5_000)
    await w.engine.reload()
    open()
    await w.settle()
    await w.advanceTo(h(24 + 8, 1))
    expect(switched(w).toSorted()).toEqual([1, 1, 2, 2])
  })

  it('a hold waits for the first answer, so it does not start in the wrong profile', async () => {
    const w = await world(h(9))
    w.service.value = 10
    const open = stall(w.service)
    const held = (name: string, on: boolean, extra: Partial<SchedulerProfile> = {}) =>
      profile(
        [point(`${name}-on`, 8, 0, 'hold', [turn(on, 1)]), point(`${name}-end`, 10, 0, 'release')],
        {
          id: name,
          name,
          ...extra,
        },
      )
    await w.create(scheduler([held('dry', true, { activeWhen: DRY }), held('other', false)]))
    await w.engine.start()
    await w.settle()
    expect(w.calls).toEqual([])
    open()
    await w.settle()
    expect(w.calls.map(({ args }) => args)).toEqual([{ on: true }])
  })

  it('the condition of a step reads what is held, and asks nothing', async () => {
    const asked: unknown[] = []
    const w = await harness({
      start: MIDNIGHT,
      devices: [{ id: 1 }],
      conditions: (_readable, held) => async (when) => {
        if (when.kind !== 'service-is') throw new Error('another tree')
        const answers = held?.([when.ref])
        asked.push([...(answers?.values() ?? [])].map(({ value }) => value))
        return { result: 'true', reason: '' }
      },
    })
    w.service.value = 10
    const step: NarrowActionStep = { ...turn(true, 1), if: DRY }
    await w.create(scheduler([profile([point('a', 0, 5, 'edge', [step])])]))
    await w.engine.start()
    await w.advanceTo(h(0, 6))
    expect(asked).toEqual([[10]])
    expect(switched(w)).toEqual([1])
  })

  it('nothing is asked or judged after it is stopped', async () => {
    const w = await world()
    const open = stall(w.service)
    await w.create(scheduler([profile(points)]))
    await w.engine.start()
    w.engine.dispose()
    open()
    await w.settle()
    w.engine.onServiceChanged(rain)
    await w.settle()
    expect(w.service.reads).toBe(1)
    expect(w.clock.timers.size).toBe(0)
  })
})
