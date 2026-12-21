import { describe, expect, it, vi } from 'vitest'
import { reportFirstPacket } from '../source-data-probe.js'

async function* packets(n: number): AsyncGenerator<number> {
  for (let i = 0; i < n; i++) yield i
}

describe('reportFirstPacket', () => {
  it('reports once, on the first packet, and passes every packet through', async () => {
    const onFirst = vi.fn()
    const seen: number[] = []
    for await (const p of reportFirstPacket(packets(3), onFirst)) seen.push(p)
    expect(seen).toEqual([0, 1, 2])
    expect(onFirst).toHaveBeenCalledTimes(1)
  })

  it('reports nothing for a source that delivered no packet', async () => {
    const onFirst = vi.fn()
    for await (const _ of reportFirstPacket(packets(0), onFirst)) void _
    expect(onFirst).not.toHaveBeenCalled()
  })
})
