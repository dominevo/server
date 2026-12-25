/** GPU fault handling: a new device context, a bounded number of times (D1245). */
import { describe, expect, it } from 'vitest'
import {
  FILTER_FAILURES_BEFORE_REBUILD,
  GPU_HEALTHY_MS,
  GPU_REBUILD_DELAYS_MS,
  GpuSessionRecovery,
  HARDWARE_ERRORS_BEFORE_REBUILD,
} from '../gpu-session-recovery.js'

describe('GpuSessionRecovery', () => {
  it('a passing filter error is not a fault, a run of them is', () => {
    const r = new GpuSessionRecovery()
    for (let i = 0; i < 20; i += 1) {
      expect(r.noteFilterFailure('picture')).toBe('passing')
      r.noteFilterSuccess()
    }
    const run = Array.from({ length: FILTER_FAILURES_BEFORE_REBUILD }, () =>
      r.noteFilterFailure('picture'),
    )
    expect(run).toEqual(['passing', 'passing', 'gpu-fault'])
    expect(r.filterFailuresTotal).toBe(23)
  })

  it('a run of configuration failures only says the filter is unusable', () => {
    const verdictOf = (last: 'configuration' | 'picture', first: 'configuration' | 'picture') => {
      const r = new GpuSessionRecovery()
      r.noteFilterFailure(first)
      for (let i = 2; i < FILTER_FAILURES_BEFORE_REBUILD; i += 1)
        r.noteFilterFailure('configuration')
      return r.noteFilterFailure(last)
    }
    expect(verdictOf('configuration', 'configuration')).toBe('unusable')
    expect(verdictOf('configuration', 'picture')).toBe('gpu-fault')
    expect(verdictOf('picture', 'configuration')).toBe('gpu-fault')
  })

  it('hardware errors between decoded pictures are not a fault', () => {
    const r = new GpuSessionRecovery()
    for (let i = 1; i < HARDWARE_ERRORS_BEFORE_REBUILD; i += 1) {
      expect(r.noteHardwareError()).toBe(false)
    }
    r.noteDecodedPicture()
    expect(r.noteHardwareError()).toBe(false)
  })

  it('rebuilds with a growing wait, then gives up', () => {
    const r = new GpuSessionRecovery()
    const steps = [0, 1, 2, 3].map((i) => r.noteFault(1_000 + i))
    expect(steps).toEqual([
      { kind: 'rebuild', attempt: 1, delayMs: GPU_REBUILD_DELAYS_MS[0] },
      { kind: 'rebuild', attempt: 2, delayMs: GPU_REBUILD_DELAYS_MS[1] },
      { kind: 'rebuild', attempt: 3, delayMs: GPU_REBUILD_DELAYS_MS[2] },
      { kind: 'give-up', rebuilds: 3 },
    ])
  })

  it('a device that lasted earns its attempts back', () => {
    const r = new GpuSessionRecovery()
    for (let i = 0; i < 3; i += 1) r.noteFault(1_000)
    expect(r.noteFault(1_000 + GPU_HEALTHY_MS - 1).kind).toBe('give-up')
    expect(r.noteFault(1_000 + GPU_HEALTHY_MS)).toMatchObject({ kind: 'rebuild', attempt: 1 })
  })
})
