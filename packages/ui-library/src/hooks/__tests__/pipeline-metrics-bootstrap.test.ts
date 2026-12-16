import { describe, it, expect, vi } from 'vitest'
import { PipelineMetricsSeed } from '../pipeline-metrics-bootstrap'

const forbidden = (): Error => Object.assign(new Error('forbidden'), { data: { code: 'FORBIDDEN' } })

describe('PipelineMetricsSeed (#1304)', () => {
  it('a FORBIDDEN answer is remembered: the admin-only read is never repeated', async () => {
    const seed = new PipelineMetricsSeed()
    const read = vi.fn().mockRejectedValue(forbidden())
    expect(await seed.seed(read)).toBeNull()
    expect(await seed.seed(read)).toBeNull()
    expect(await seed.seed(read)).toBeNull()
    expect(read).toHaveBeenCalledTimes(1)
    expect(seed.isDenied).toBe(true)
  })

  it('an administrator gets the value, every time', async () => {
    const seed = new PipelineMetricsSeed()
    const read = vi.fn().mockResolvedValue({ phase: 'running' })
    expect(await seed.seed(read)).toEqual({ phase: 'running' })
    expect(await seed.seed(read)).toEqual({ phase: 'running' })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a transient failure is a miss, not a denial', async () => {
    const seed = new PipelineMetricsSeed()
    const read = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(1)
    expect(await seed.seed(read)).toBeNull()
    expect(await seed.seed(read)).toBe(1)
    expect(seed.isDenied).toBe(false)
  })
})
