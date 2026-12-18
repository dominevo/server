import { describe, expect, it } from 'vitest'
import { sparklinePointLabel } from '../Sparkline'

describe('the sparkline point label', () => {
  it('names a time series point by its time, never the raw epoch number', () => {
    const t0 = Date.UTC(2026, 11, 18, 10, 0)
    const xs = [t0, t0 + 3_600_000]
    const label = sparklinePointLabel(xs[1] ?? 0, xs, true)
    expect(label).not.toContain(String(xs[1]))
    expect(label).toMatch(/\d{1,2}[:.]\d{2}/)
  })

  it('keeps an epoch index as the bare number', () => {
    expect(sparklinePointLabel(7, [1, 7], false)).toBe('7')
  })
})
