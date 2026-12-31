import { describe, expect, it } from 'vitest'
import { mapBounded } from '../map-bounded.js'

describe('mapBounded', () => {
  it('keeps the order of the items', async () => {
    const result = await mapBounded([3, 1, 2], 2, async (n) => {
      for (let i = 0; i < n; i++) await Promise.resolve()
      return n * 10
    })
    expect(result).toEqual([30, 10, 20])
  })

  it('starts nothing more after a failure and fails only once every started item ended', async () => {
    const ended: number[] = []
    await expect(
      mapBounded([0, 1, 2, 3], 2, async (n) => {
        if (n === 0) throw new Error('boom')
        for (let i = 0; i < 5; i++) await Promise.resolve()
        ended.push(n)
      }),
    ).rejects.toThrow('boom')
    expect(ended).toEqual([1])
  })
})
