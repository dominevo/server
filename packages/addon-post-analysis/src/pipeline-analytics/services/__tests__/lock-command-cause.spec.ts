/** Which command opened the lock, by what name, and when that is not known (planning#1683). */
import {
  type DeviceCommandSettledEvent,
  LOCK_OPERATION_WINDOW_MS,
  type TransitionActor,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type LogLine, makeRecordingLogger } from '../../__tests__/boot-analytics.js'
import { LOCK_CAUSE_NAME_MS, LOCK_CAUSE_WAIT_MS, lockCommandCause } from '../lock-command-cause.js'
import { LOCK_COMMAND_CLOCK_SKEW_MS, LockCommandMemory } from '../lock-command-memory.js'
import { lockCommandBy, type LockCommandNamePorts } from '../lock-command-names.js'

const LOCK = 5001
const AT = 1_700_000_000_000
const anna: TransitionActor = {
  kind: 'user',
  userId: 'u-anna',
  username: 'anna',
  credential: 'session',
}
const block: TransitionActor = { kind: 'addon', addonId: 'core-block-b1' }

const command = (over: Partial<DeviceCommandSettledEvent> = {}): DeviceCommandSettledEvent => ({
  deviceId: LOCK,
  action: 'lock.unlock',
  outcome: 'ok',
  actor: anna,
  at: AT - 800,
  ...over,
})
const memoryOf = (...events: DeviceCommandSettledEvent[]): LockCommandMemory => {
  const memory = new LockCommandMemory()
  for (const event of events) memory.record(event)
  return memory
}
const verdict = (...events: DeviceCommandSettledEvent[]) =>
  memoryOf(...events).causeOf(LOCK, AT).verdict

describe('LockCommandMemory', () => {
  it('one opening command asked for before the edge is the cause', () => {
    expect(verdict(command())).toBe('one')
    expect(verdict(command({ action: 'lock.open' }))).toBe('one')
    expect(verdict(command(), command({ at: AT - 200 }))).toBe('one')
  })

  it('a command asked for after the edge did not cause it, beyond two clocks that disagree', () => {
    expect(verdict(command({ at: AT + LOCK_COMMAND_CLOCK_SKEW_MS }))).toBe('one')
    expect(verdict(command({ at: AT + LOCK_COMMAND_CLOCK_SKEW_MS + 1 }))).toBe('none')
    // Nor does it put the one before it in doubt.
    expect(verdict(command(), command({ actor: block, at: AT + 300 }))).toBe('one')
    expect(verdict(command(), command({ action: 'lock.lock', at: AT + 300 }))).toBe('one')
  })

  it('an old command, a failed one, one that locks, or another lock is no cause', () => {
    expect(verdict(command({ at: AT - LOCK_OPERATION_WINDOW_MS - 1 }))).toBe('none')
    expect(verdict(command({ outcome: 'failed' }))).toBe('none')
    expect(verdict(command({ action: 'lock.lock' }))).toBe('none')
    expect(verdict(command({ deviceId: 7 }))).toBe('none')
    expect(verdict(command({ action: 'light.on' }))).toBe('none')
  })

  it('two people, or a lock command after the opening one, is a doubt', () => {
    expect(verdict(command(), command({ actor: block, at: AT - 100 }))).toBe('doubt')
    expect(verdict(command(), command({ action: 'lock.lock', at: AT - 100 }))).toBe('doubt')
    expect(verdict(command(), command({ outcome: 'failed', at: AT - 100 }))).toBe('doubt')
    // Locking first and opening after is one answer.
    expect(verdict(command({ action: 'lock.lock', at: AT - 900 }), command())).toBe('one')
  })

  it('a command that already opened the lock does not explain the next opening', () => {
    const memory = memoryOf(command({ at: AT - 6000 }))
    memory.locked(LOCK, AT - 3000)
    expect(memory.causeOf(LOCK, AT).verdict).toBe('none')
    // A call that ended only after the locking still belongs to the opening before it.
    memory.record(command({ at: AT - 6000, actor: block }))
    expect(memory.causeOf(LOCK, AT).verdict).toBe('none')
  })

  it('locking again does not take the cause from the opening before it', () => {
    const memory = memoryOf(command())
    memory.locked(LOCK, AT + 400)
    expect(memory.causeOf(LOCK, AT).verdict).toBe('one')
  })
})

const names = (over: Partial<LockCommandNamePorts> = {}): LockCommandNamePorts => ({
  accountNames: () => Promise.resolve(new Map([['u-anna', 'Anna B']])),
  addonNames: () => Promise.resolve(new Map([['bridge', 'Voice bridge']])),
  actionNames: () => Promise.resolve(new Map([['a1', 'Welcome home']])),
  blockNames: () => Promise.resolve(new Map([['b1', 'Evening']])),
  ...over,
})
const down = () => Promise.reject(new Error('down'))

describe('lockCommandBy', () => {
  it.each<[string, TransitionActor, string]>([
    ['a person', anna, 'Anna B'],
    ['an automation', block, 'Evening'],
    ['a service', { kind: 'addon', addonId: 'bridge' }, 'Voice bridge'],
    [
      'who a service relayed',
      {
        kind: 'addon',
        addonId: 'bridge',
        onBehalf: { source: 'homeassistant', principalId: 'p-9', principalName: 'Luca' },
      },
      'Luca',
    ],
    [
      'an action',
      { kind: 'action', addonId: 'x', actionId: 'a1', runId: 'r', automationId: 'b1' },
      'Welcome home',
    ],
  ])('%s by the display name', async (_what, actor, name) => {
    expect(await lockCommandBy(actor, names())).toEqual({ kind: 'named', name })
  })

  it('an id is never a name', async () => {
    const failing = names({ accountNames: down, addonNames: down, blockNames: down })
    expect(await lockCommandBy(anna, failing)).toEqual({ kind: 'named', name: 'anna' })
    expect(await lockCommandBy({ ...anna, username: anna.userId }, failing)).toBeNull()
    expect(
      await lockCommandBy(
        {
          kind: 'addon',
          addonId: 'bridge',
          onBehalf: { source: 'homeassistant', principalId: 'p-9', principalName: 'p-9' },
        },
        names(),
      ),
    ).toEqual({ kind: 'named', name: 'Voice bridge' })
    expect(await lockCommandBy(block, failing)).toEqual({ kind: 'automation' })
    expect(await lockCommandBy({ kind: 'addon', addonId: 'other' }, names())).toBeNull()
    expect(await lockCommandBy({ kind: 'node', nodeId: 'n-1' }, names())).toBeNull()
  })
})

describe('lockCommandCause', () => {
  function run(value: Record<string, unknown>, memory: LockCommandMemory, late?: () => void) {
    const logs: LogLine[] = []
    let clock = AT
    let sleeps = 0
    const by = lockCommandCause(
      {
        causeOf: () => memory.causeOf(LOCK, AT),
        nameOf: (actor) => lockCommandBy(actor, names()),
        sleep: (ms) => {
          clock += ms
          sleeps += 1
          if (sleeps === 2) late?.()
          return new Promise((resolve) => setTimeout(resolve, 5))
        },
        now: () => clock,
        logger: makeRecordingLogger(logs),
      },
      { deviceId: LOCK, value, eventTs: AT, startedAt: AT },
    )
    return by.then((answer) => ({ by: answer, logs, waited: clock - AT }))
  }
  const opened = (principal?: unknown) => ({
    state: 'unlocked',
    ...(principal === undefined
      ? {}
      : { lastOperation: { operation: 'unlock', at: AT, principal } }),
  })
  const said = (over: Record<string, unknown>) =>
    opened({
      kind: 'lock-user',
      userRef: null,
      name: null,
      method: 'remote',
      source: 'x',
      ...over,
    })

  it('a command that settles just after the edge is waited for', async () => {
    const memory = new LockCommandMemory()
    const { by } = await run(opened(), memory, () => memory.record(command({ at: AT - 150 })))
    expect(by).toEqual({ kind: 'named', name: 'Anna B' })
  })

  it('"remotely" asks the hub; a badge, the thumb-turn or a slot is the lock answering', async () => {
    expect((await run(said({}), memoryOf(command()))).by).not.toBeNull()
    for (const own of [{ method: 'manual' }, { method: 'rfid' }, { userRef: '3' }]) {
      expect((await run(said(own), memoryOf(command()))).by).toBeNull()
    }
  })

  it('no command: bounded, one tagged line, no identifier in it', async () => {
    const { by, logs, waited } = await run(opened(), new LockCommandMemory())
    expect(by).toBeNull()
    expect(waited).toBeLessThanOrEqual(LOCK_CAUSE_WAIT_MS)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.extras).toEqual({ tags: { deviceId: LOCK }, meta: { verdict: 'none' } })
    const known = await run(opened(), memoryOf(command()))
    expect(JSON.stringify(known.logs)).not.toMatch(/anna/i)
  })

  it('a name that never comes costs the name, after its own second', async () => {
    let clock = AT
    const answer = await lockCommandCause(
      {
        causeOf: () => memoryOf(command()).causeOf(LOCK, AT),
        nameOf: () => new Promise(() => undefined),
        sleep: async (ms) => {
          clock += ms
        },
        now: () => clock,
        logger: makeRecordingLogger([]),
      },
      { deviceId: LOCK, value: opened(), eventTs: AT, startedAt: AT },
    )
    expect(answer).toBeNull()
    expect(clock - AT).toBe(LOCK_CAUSE_NAME_MS)
  }, 1_000)

  it('locking, or a word on the way, asks nothing', async () => {
    for (const state of ['locked', 'unlocking', 'jammed']) {
      const { by, logs } = await run({ state }, memoryOf(command()))
      expect([by, logs.length]).toEqual([null, 0])
    }
  })
})
