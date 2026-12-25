import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { DURABLE_GATE_BOUND_MS, DurableGate } from '../durable-gate.js'

function makeGate(): { gate: DurableGate; state: { now: number; answered: boolean } } {
  const state = { now: 1_000, answered: false }
  const gate = new DurableGate({
    load: async () => {},
    hasAnswered: () => state.answered,
    logger: makeSilentLogger(),
    now: () => state.now,
    name: 'test',
  })
  return { gate, state }
}

describe('DurableGate (planning#1580)', () => {
  it('holds the work until the ledger answered, then runs it in order', async () => {
    const { gate, state } = makeGate()
    const ran: string[] = []
    gate.run(() => ran.push('first'))
    gate.run(() => ran.push('second'))
    await gate.open()
    expect(ran).toEqual([])
    state.answered = true
    await gate.open()
    expect(ran).toEqual(['first', 'second'])
    gate.run(() => ran.push('third'))
    expect(ran).toEqual(['first', 'second', 'third'])
  })

  it('a ledger that never answers does not swallow the work: past the bound it runs', async () => {
    const { gate, state } = makeGate()
    const ran: string[] = []
    gate.run(() => ran.push('first'))
    await gate.open()
    state.now += DURABLE_GATE_BOUND_MS - 1
    await gate.open()
    expect(ran).toEqual([])
    state.now += 1
    await gate.open()
    expect(ran).toEqual(['first'])
  })
})
