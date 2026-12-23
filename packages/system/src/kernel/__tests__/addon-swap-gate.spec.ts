import { describe, expect, it } from 'vitest'
import { AddonSwapGate } from '../addon-swap-gate.js'

describe('AddonSwapGate', () => {
  it('settles at once when nothing is being swapped', async () => {
    const gate = new AddonSwapGate()
    await expect(gate.whenSettled('/a')).resolves.toBeUndefined()
    expect(gate.isSwapping('/a')).toBe(false)
  })

  it('holds waiters until the ticket ends, and end is idempotent', async () => {
    const gate = new AddonSwapGate()
    const ticket = gate.begin('/a')
    let released = false
    const waiter = gate.whenSettled('/a').then(() => {
      released = true
    })
    await Promise.resolve()
    expect(released).toBe(false)
    expect(gate.isSwapping('/a')).toBe(true)
    ticket.end()
    ticket.end()
    await waiter
    expect(gate.isSwapping('/a')).toBe(false)
  })

  it('nests overlapping swaps of one folder', async () => {
    const gate = new AddonSwapGate()
    const first = gate.begin('/a')
    const second = gate.begin('/a')
    first.end()
    expect(gate.isSwapping('/a')).toBe(true)
    second.end()
    expect(gate.isSwapping('/a')).toBe(false)
  })

  it('whenAllSettled waits for a swap that opens while it waits on another', async () => {
    const gate = new AddonSwapGate()
    const one = gate.begin('/one')
    let done = false
    const all = gate.whenAllSettled(['/one', '/two']).then(() => {
      done = true
    })
    const two = gate.begin('/two')
    one.end()
    await Promise.resolve()
    await Promise.resolve()
    expect(done).toBe(false)
    two.end()
    await all
    expect(done).toBe(true)
  })

  it('tells listeners when a swap opens and ends', () => {
    const gate = new AddonSwapGate()
    let calls = 0
    const off = gate.onChange(() => {
      calls += 1
    })
    gate.begin('/a').end()
    off()
    gate.begin('/a').end()
    expect(calls).toBe(2)
  })
})
