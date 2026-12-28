// @vitest-environment node
/**
 * What a run of `runAutomation` asks of the hub: which procedure, with what, when, and what it says
 * in the log. The running text of a block is covered by `generated-block.spec.ts`; here the hub is
 * a fake that answers EVERY procedure, so a call that goes to the wrong one is seen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutomationRecipeSchema } from '../recipe.js'
import { runAutomation } from '../run/run-automation.js'
import { triggerVariablesOf } from '../trigger-variables.js'
import { type AutomationWhen, AutomationWhenSchema } from '../when.js'
import { FakeHost, turn } from './fake-host.js'
import { NIGHT_CLOSE_AND_ARM } from './recipe.spec.js'

const command = (actionId: string, ...ids: readonly number[]) => ({
  kind: 'command',
  target: { kind: 'devices', ids },
  actionId,
})
const BY_HAND = { kind: 'manual' }

let stops: (() => void)[] = []
beforeEach(() => void vi.useFakeTimers({ now: 0 }))
afterEach(() => {
  for (const stop of stops) stop()
  stops = []
  vi.useRealTimers()
})

/** An automation that has started and read what its devices report. */
async function running(
  when: unknown,
  actions: readonly unknown[],
  slices: Readonly<Record<string, unknown>> = {},
  startsAt = 0,
): Promise<FakeHost> {
  const host = new FakeHost('a', startsAt)
  for (const [key, slice] of Object.entries(slices)) host.slices.set(key, slice)
  stops.push(runAutomation(host.host(), AutomationRecipeSchema.parse({ when, actions })))
  await turn()
  return host
}

async function ranByHand(actions: readonly unknown[]): Promise<FakeHost> {
  const host = await running(BY_HAND, actions)
  host.runByHand(false)
  await turn()
  return host
}

describe('when it starts', () => {
  it('a schedule fires on the minute, every minute, however late the block started', async () => {
    const at: number[] = []
    const host = await running(
      { kind: 'schedule', cron: '* * * * *' },
      [{ kind: 'wait', seconds: 1 }],
      {},
      37_250,
    )
    for (let second = 0; second < 5 * 60; second += 1) {
      const before = host.traces().length
      await turn(1_000)
      if (host.traces().length > before) at.push(host.traces().at(-1)?.startedAt ?? 0)
    }
    expect(at).toEqual([60_000, 120_000, 180_000, 240_000, 300_000])
  })

  it('a state that changed with no event starts it at the next reconcile, read as the device reported it', async () => {
    const host = await running(
      {
        kind: 'device-becomes',
        deviceId: 1023,
        cap: 'alarm-panel',
        fieldPath: 'state',
        becomes: 'armed-away',
      },
      [command('button.press', 616)],
      { '1023|alarm-panel': { state: 'disarmed' } },
    )
    host.slices.set('1023|alarm-panel', { state: 'armed-away' })
    await turn(14_000)
    expect(host.inputsOf('button.press')).toEqual([])
    await turn(1_000)
    expect(host.inputsOf('button.press')).toEqual([{ deviceId: 616 }])
    expect(host.inputsOf('deviceState.getCapSlice')[0]).toEqual({
      deviceId: 1023,
      capName: 'alarm-panel',
      confirmed: true,
    })
  })

  it('a tree of states is kept fresh by the start, by the events and by the reconcile', async () => {
    const isOpen = {
      kind: 'device-is',
      deviceId: 7,
      cap: 'contact',
      fieldPath: 'open',
      operator: 'eq',
      value: true,
    }
    const contact = (open: boolean) => ({ '7|contact': { open } })
    const started = await running(isOpen, [command('button.press', 616)], contact(true))
    await turn(15_000)
    // true when it started: the first look only seeds
    expect(started.inputsOf('button.press')).toEqual([])

    const told = await running(isOpen, [command('button.press', 616)], contact(false))
    told.slices.set('7|contact', { open: true })
    told.emit('device.state-changed', { deviceId: 7, capName: 'contact', slice: { open: true } }, 7)
    await turn(1_000)
    expect(told.inputsOf('button.press')).toHaveLength(1)

    const untold = await running(isOpen, [command('button.press', 616)], contact(false))
    untold.slices.set('7|contact', { open: true })
    await turn(15_000)
    expect(untold.inputsOf('button.press')).toHaveLength(1)
  })
})

describe('what a fault starts', () => {
  const raised = { kind: 'device-fault-raised', deviceId: 9, codes: ['low-battery'] }
  const faults = (...codes: readonly string[]) => ({
    active: codes.length > 0,
    code: codes[0] ?? null,
    faults: codes.map((code) => ({ code, label: code, severity: 'error' })),
  })

  it('watches the whole list, hands the code to the steps and logs it on the device', async () => {
    const host = await running(
      raised,
      [{ ...command('button.press', 616), args: { label: '{{vars.faultCode}}' } }],
      { '9|error': faults('unreachable') },
    )
    // it joins the list behind the principal one
    host.slices.set('9|error', faults('unreachable', 'low-battery'))
    host.emit('device.state-changed', { deviceId: 9, capName: 'error' }, 9)
    await turn()
    expect(host.inputsOf('button.press')).toEqual([{ deviceId: 616, label: 'low-battery' }])
    expect(host.traces()[0]?.trigger).toMatchObject({
      kind: 'device-fault-raised',
      vars: { deviceId: 9, faultCode: 'low-battery' },
    })
    expect(host.inputsOf('info: device fault raised — fault low-battery')).toMatchObject([
      { tags: { deviceId: 9 } },
    ])
  })
})

describe('who operated the lock', () => {
  const unlocked = (principal?: object) => ({
    kind: 'device-becomes',
    deviceId: 9,
    cap: 'lock-control',
    fieldPath: 'state',
    becomes: 'unlocked',
    ...(principal === undefined ? {} : { principal }),
  })
  const byAlice = { users: [{ name: 'Alice' }] }
  const operated = (name: string, at: number) => ({
    state: 'unlocked',
    lastOperation: {
      operation: 'unlock',
      at,
      principal: { kind: 'lock-user', userRef: '3', name, method: 'pin', source: 'matter' },
    },
  })
  const opened = async (when: object, slice: object, ...refused: readonly string[]) => {
    const host = await running(when, [command('button.press', 616)], {
      '9|lock-control': { state: 'locked' },
    })
    for (const what of refused) host.refused.add(what)
    host.slices.set('9|lock-control', slice)
    host.emit('device.state-changed', { deviceId: 9, capName: 'lock-control' }, 9)
    await turn(10)
    return host
  }

  it('is read only by a trigger that filters on it', async () => {
    const reads = (host: FakeHost) => host.inputsOf('deviceState.getCapSlice').length
    const anyone = await opened(unlocked(), operated('Alice', 0))
    const alice = await opened(unlocked(byAlice), operated('Alice', 0))
    expect(anyone.traces()[0]?.trigger.vars).not.toHaveProperty('principalName')
    expect(alice.traces()[0]?.trigger.vars).toMatchObject({ principalName: 'Alice' })
    expect(reads(alice)).toBe(reads(anyone) + 1)
    const bob = await opened(unlocked(byAlice), operated('Bob', 0))
    expect(bob.inputsOf('button.press')).toEqual([])
  })

  it('a failure on the way is caught and logged on the device', async () => {
    const host = await opened(
      unlocked(byAlice),
      operated('Bob', 0),
      'lock trigger filtered — the lock was operated by Bob',
    )
    expect(host.inputsOf('warn: lock trigger failed')).toMatchObject([
      { tags: { deviceId: 9 }, error: 'the log is broken' },
    ])
  })
})

describe('the variables of a trigger', () => {
  const cases: readonly (readonly [string, AutomationWhen, string, Record<string, unknown>])[] = [
    [
      'detection',
      AutomationWhenSchema.parse({
        kind: 'detection',
        deviceIds: [7],
        subjects: [{ macro: 'person' }],
      }),
      'pipeline-analytics.track-lifecycle',
      { trackId: 't1', bestClassName: 'person', bestConfidence: 0.9, phase: 'start' },
    ],
    [
      'stationary',
      { kind: 'stationary', deviceIds: [7], phase: 'appeared' },
      'pipeline-analytics.stationary-changed',
      { className: 'car', phase: 'appeared', entryId: 'e1', zones: [] },
    ],
  ]

  it.each(
    cases,
  )('%s: the run has exactly those the editor offers', async (_k, when, category, data) => {
    const host = await running(when, [{ kind: 'wait', seconds: 1 }])
    host.emit(category, { deviceId: 7, ...data }, 7)
    await turn(1_000)
    const vars = host.traces()[0]?.trigger.vars ?? {}
    // `leaf` and `at` say which row fired and when, for every kind
    const own = Object.keys(vars).filter((name) => name !== 'leaf' && name !== 'at')
    expect(own.sort()).toEqual(
      triggerVariablesOf(when)
        .map((v) => v.name)
        .sort(),
    )
  })
})

describe('what its steps do', () => {
  it('in the order they were written, each after the one before', async () => {
    const host = new FakeHost('a', 0)
    stops.push(runAutomation(host.host(), NIGHT_CLOSE_AND_ARM))
    await turn()
    host.runByHand(false)
    await turn(19_999)
    expect(host.inputsOf('cover.')).toEqual([{ deviceId: 1453 }])
    expect(host.inputsOf('alarmPanel.')).toEqual([])
    await turn(1)
    // the cap is `alarm-panel`; its router is `alarmPanel`
    expect(host.inputsOf('alarmPanel.arm')).toMatchObject([{ deviceId: 1023 }])
  })

  it('the first that fails stops the rest, and the log says so', async () => {
    const host = await running(BY_HAND, [command('lock.lock', 7), command('button.press', 616)])
    host.refused.add('lockControl.lock')
    host.runByHand(false)
    await turn()
    expect(host.inputsOf('button.press')).toEqual([])
    expect(host.outcomes()).toEqual(['failed'])
    expect(host.inputsOf('warn: action failed — stopping the sequence')).toHaveLength(1)
  })

  it('an action the vocabulary no longer knows fails when it runs, and touches no device', async () => {
    // stored before the action was renamed: a new save would refuse it
    const host = new FakeHost('a', 0)
    const target = { kind: 'devices' as const, ids: [7] }
    stops.push(
      runAutomation(host.host(), {
        when: { kind: 'manual' },
        actions: [{ kind: 'command', target, actionId: 'cover.renamed' }],
      }),
    )
    await turn()
    host.runByHand(false)
    await turn()
    expect(host.outcomes()).toEqual(['failed'])
    expect(host.traces()[0]?.steps[0]).toMatchObject({
      kind: 'command',
      outcome: 'error',
      actionId: 'cover.renamed',
      deviceId: 7,
    })
    expect(host.inputsOf('cover')).toEqual([])
  })

  it('a command for several devices is sent to each', async () => {
    const host = await ranByHand([command('lock.lock', 101, 102)])
    expect(host.inputsOf('lockControl.lock')).toEqual([{ deviceId: 101 }, { deviceId: 102 }])
  })

  it('a probe, and a request inside the branch that is true, are made', async () => {
    const host = await ranByHand([
      { kind: 'probe', host: '192.0.2.8', port: 80, timeoutSeconds: 3 },
      {
        kind: 'choose',
        branches: [
          {
            if: { kind: 'all', children: [] },
            steps: [
              { kind: 'http-request', method: 'GET', url: 'http://192.0.2.8/x', timeoutSeconds: 5 },
            ],
          },
        ],
      },
    ])
    expect(host.inputsOf('connect')).toEqual([['192.0.2.8', 80, 3_000]])
    expect(host.inputsOf('fetch')).toEqual(['http://192.0.2.8/x'])
    expect(host.outcomes()).toEqual(['ran'])
  })
})
