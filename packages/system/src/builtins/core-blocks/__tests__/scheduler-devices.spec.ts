import type { AutomationStateLeaf, NarrowActionStep, SchedulerInput } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createSchedulerDevices } from '../scheduler/scheduler-devices.js'
import { ALL_DAYS, at, harness } from './scheduler-support.js'

const OLD = 41
const NEW = 52
const OTHER = 7
const GONE = 999

function open(...ids: number[]): NarrowActionStep {
  return { kind: 'command', target: { kind: 'devices', ids }, actionId: 'cover.open', args: {} }
}

function lit(deviceId: number): AutomationStateLeaf {
  return {
    kind: 'device-is',
    deviceId,
    cap: 'switch',
    fieldPath: 'on',
    operator: 'eq',
    value: true,
  }
}

function input(over: Partial<SchedulerInput> = {}): SchedulerInput {
  return {
    name: 'Blinds',
    enabled: true,
    priority: 0,
    maxLateMs: 600_000,
    tags: ['home'],
    profiles: [
      {
        id: 'p',
        name: 'P',
        enabled: true,
        days: [...ALL_DAYS],
        points: [
          { id: 'a', at: { kind: 'clock', hh: 8, mm: 0 }, mode: 'edge', steps: [open(OLD)] },
        ],
      },
    ],
    ...over,
  }
}

async function setup() {
  const w = await harness({
    start: at('2026-03-09T23:00:00Z'),
    devices: [{ id: OLD }, { id: NEW }],
  })
  let reloads = 0
  const devices = createSchedulerDevices({
    store: w.store,
    reload: async () => {
      reloads += 1
    },
    logger: w.logs.logger,
  })
  return { w, devices, reloads: () => reloads }
}

describe('scheduler devices — the fold', () => {
  it('re-points every place that names the device and keeps tags, the enabled flag and processedUntil', async () => {
    const { w, devices, reloads } = await setup()
    const made = await w.store.create(
      input({
        activeWhen: lit(OLD),
        profiles: [
          {
            id: 'p',
            name: 'P',
            enabled: true,
            activeWhen: lit(OLD),
            days: [...ALL_DAYS],
            points: [
              {
                id: 'a',
                at: { kind: 'clock', hh: 8, mm: 0 },
                mode: 'edge',
                conditions: lit(OLD),
                steps: [open(OLD, OTHER), { ...open(OTHER), if: lit(OLD), else: [open(OLD)] }],
              },
            ],
          },
        ],
      }),
    )
    await w.store.setProcessedUntil(made.id, 12345)
    const out = await devices.repoint(OLD, NEW, false)
    expect(out.map((o) => o.outcome)).toEqual(['repointed'])
    const after = await w.store.get(made.id)
    expect(JSON.stringify(after)).not.toContain(String(OLD))
    expect(JSON.stringify(after)).toContain(String(NEW))
    expect(after?.tags).toEqual(['home'])
    expect(after?.enabled).toBe(true)
    expect(await w.store.processedUntil(made.id)).toBe(12345)
    expect(reloads()).toBe(1)
    // A second run finds nothing left.
    expect(await devices.repoint(OLD, NEW, false)).toEqual([])
    expect(reloads()).toBe(1)
  })

  it('an unrelated missing device in the same scheduler does not block the re-point', async () => {
    const { w, devices } = await setup()
    const made = await w.store.create(
      input({
        profiles: [
          {
            id: 'p',
            name: 'P',
            enabled: true,
            days: [...ALL_DAYS],
            points: [
              {
                id: 'a',
                at: { kind: 'clock', hh: 8, mm: 0 },
                mode: 'edge',
                steps: [open(OLD, GONE)],
              },
            ],
          },
        ],
      }),
    )
    const out = await devices.repoint(OLD, NEW, false)
    expect(out.map((o) => o.outcome)).toEqual(['repointed'])
    const ids = (await w.store.get(made.id))?.profiles[0]?.points[0]?.steps[0]
    expect(ids).toMatchObject({ target: { ids: [NEW, GONE] } })
  })

  it('never lists the new device twice when the scheduler already names it', async () => {
    const { w, devices } = await setup()
    const made = await w.store.create(
      input({
        profiles: [
          {
            id: 'p',
            name: 'P',
            enabled: true,
            days: [...ALL_DAYS],
            points: [
              {
                id: 'a',
                at: { kind: 'clock', hh: 8, mm: 0 },
                mode: 'edge',
                steps: [open(NEW, OLD)],
              },
            ],
          },
        ],
      }),
    )
    await devices.repoint(OLD, NEW, false)
    expect((await w.store.get(made.id))?.profiles[0]?.points[0]?.steps[0]).toMatchObject({
      target: { ids: [NEW] },
    })
  })

  it('a dry run writes nothing, reloads nothing and says what would move', async () => {
    const { w, devices, reloads } = await setup()
    const made = await w.store.create(input())
    const before = JSON.stringify(await w.store.get(made.id))
    const out = await devices.repoint(OLD, NEW, true)
    expect(out.map((o) => o.outcome)).toEqual(['would-repoint'])
    expect(JSON.stringify(await w.store.get(made.id))).toBe(before)
    expect(reloads()).toBe(0)
  })

  it('a selection moves only the schedulers it accepts', async () => {
    const { w, devices } = await setup()
    const child = await w.store.create(input())
    const own = await w.store.create(input({ name: 'Two' }))
    const out = await devices.repoint(OLD, NEW, false, (id) => id === child.id)
    expect(out.map((o) => o.schedulerId)).toEqual([child.id])
    expect(JSON.stringify(await w.store.get(own.id))).toContain(String(OLD))
  })

  it('counts the schedulers naming each device', async () => {
    const { w, devices } = await setup()
    await w.store.create(input())
    await w.store.create(input({ name: 'Two' }))
    expect((await devices.countByDevice()).get(OLD)).toBe(2)
    expect((await devices.naming(OLD)).length).toBe(2)
    expect(await devices.naming(NEW)).toEqual([])
  })
})

describe('scheduler devices — the deletion', () => {
  it('drops the device from a target that acts on others, and a step with nothing left goes', async () => {
    const { w, devices } = await setup()
    const made = await w.store.create(
      input({
        profiles: [
          {
            id: 'p',
            name: 'P',
            enabled: true,
            days: [...ALL_DAYS],
            points: [
              {
                id: 'a',
                at: { kind: 'clock', hh: 8, mm: 0 },
                mode: 'edge',
                steps: [open(OLD, OTHER), open(OLD)],
              },
            ],
          },
        ],
      }),
    )
    const out = await devices.drop(OLD)
    expect(out[0]).toMatchObject({
      narrowedTargets: 1,
      removedSteps: 1,
      switchedOff: false,
      written: true,
    })
    const after = await w.store.get(made.id)
    expect(after?.enabled).toBe(true)
    expect(after?.profiles[0]?.points[0]?.steps).toEqual([open(OTHER)])
    // Idempotent.
    expect(await devices.drop(OLD)).toEqual([])
  })

  it('a schedule left with no step is kept, switched off and logged with the device tag', async () => {
    const { w, devices } = await setup()
    const made = await w.store.create(input())
    const out = await devices.drop(OLD)
    expect(out[0]).toMatchObject({ switchedOff: true, written: true })
    const after = await w.store.get(made.id)
    expect(after).not.toBeNull()
    expect(after?.enabled).toBe(false)
    expect(
      w.logs.lines.some(
        (l) => l.message.includes('switched off') && l.extras?.tags?.deviceId === OLD,
      ),
    ).toBe(true)
    expect(await devices.drop(OLD)).toEqual([])
  })

  it('a condition naming the device is kept and reported, never dropped', async () => {
    const { w, devices } = await setup()
    const made = await w.store.create(
      input({
        activeWhen: lit(OLD),
        profiles: [
          {
            id: 'p',
            name: 'P',
            enabled: true,
            days: [...ALL_DAYS],
            points: [
              { id: 'a', at: { kind: 'clock', hh: 8, mm: 0 }, mode: 'edge', steps: [open(OTHER)] },
            ],
          },
        ],
      }),
    )
    const out = await devices.drop(OLD)
    expect(out[0]).toMatchObject({ stillNames: true, written: false })
    const after = await w.store.get(made.id)
    expect(after?.activeWhen).toEqual(lit(OLD))
    expect(after?.enabled).toBe(true)
    // Idempotent: reported again, written never.
    expect((await devices.drop(OLD))[0]).toMatchObject({ stillNames: true, written: false })
  })
})
