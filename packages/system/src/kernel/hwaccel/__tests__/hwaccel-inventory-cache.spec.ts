/**
 * The inventory is read ONCE per TTL window per process, however many resolvers
 * ask. `addon-context-factory` builds one resolver per addon context, and the
 * real probe can run nvidia-smi (5 s) or PowerShell (15 s): a cache per
 * resolver would pay that for every context every window. No `inventoryCache`
 * is passed anywhere in this file, so the process-wide default is what is under
 * test; each test starts at its own clock epoch so an earlier window is expired.
 */
import type { ComputeInventory, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createKernelHwAccel, INVENTORY_TTL_MS } from '../hwaccel-resolver.js'

const MAC: ComputeInventory = {
  platform: 'darwin',
  arch: 'arm64',
  units: [{ id: 'cpu', kind: 'cpu', vendor: 'apple', openable: true, evidence: 'os.cpus()' }],
}

function countingProbe(refused: readonly string[] = []): {
  readonly probe: () => Promise<{ inventory: ComputeInventory; refused: readonly string[] }>
  readonly calls: () => number
} {
  let calls = 0
  return {
    probe: async () => {
      calls += 1
      return { inventory: MAC, refused }
    },
    calls: () => calls,
  }
}

function warnLogger(lines: string[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message) => lines.push(message),
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

describe('the decode inventory cache is process-wide with a TTL', () => {
  it('two resolvers asking together share one probe', async () => {
    const { probe, calls } = countingProbe()
    const now = () => 1_000_000
    const a = createKernelHwAccel({ probeInventory: probe, now })
    const b = createKernelHwAccel({ probeInventory: probe, now })
    await Promise.all([a.resolve(null), b.resolve(null)])
    expect(calls()).toBe(1)
  })

  it('serves one probe until the TTL, then asks again', async () => {
    const { probe, calls } = countingProbe()
    let clock = 2_000_000
    const hw = createKernelHwAccel({ probeInventory: probe, now: () => clock })
    await hw.resolve(null)
    clock += INVENTORY_TTL_MS - 1
    await hw.resolve(null)
    expect(calls()).toBe(1)
    clock += 1
    await hw.resolve(null)
    expect(calls()).toBe(2)
  })

  it('a refusal is reported once across resolvers', async () => {
    const { probe } = countingProbe(['/dev/dri/renderD128'])
    const lines: string[] = []
    const now = () => 3_000_000
    const a = createKernelHwAccel({ probeInventory: probe, now, logger: warnLogger(lines) })
    const b = createKernelHwAccel({ probeInventory: probe, now, logger: warnLogger(lines) })
    await a.resolve(null)
    await b.resolve(null)
    expect(lines.filter((l) => l.includes('cannot open'))).toHaveLength(1)
  })
})
