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
      expect(r.noteFilterFailure()).toBe(false)
      r.noteFilterSuccess()
    }
    const run = Array.from({ length: FILTER_FAILURES_BEFORE_REBUILD }, () => r.noteFilterFailure())
    expect(run).toEqual([false, false, true])
    expect(r.filterFailuresTotal).toBe(23)
  })

  it('hardware errors between decoded pictures are not a fault', () => {
    const r = new GpuSessionRecovery()
    for (let i = 1; i < HARDWARE_ERRORS_BEFORE_REBUILD; i += 1) {
      expect(r.noteHardwareError()).toBe(false)
    }
    r.noteDecodedSurface()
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
