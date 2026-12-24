/**
 * `PlatformScorer.probeHardware` caps the available RAM it reports at what the
 * process may use: the model picker budgets a quarter of that figure, and in a
 * container with a memory limit the machine's available RAM can exceed the
 * whole allowance.
 */
import { readUsableMemory, type UsableMemory } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import type { ComputeProbeHost } from '../compute-inventory-probe.js'
import { nodeCoralFs } from '../coral-accelerators.js'
import { PlatformScorer } from '../platform-scorer.js'

const MB = 1024 * 1024

const computeHost: ComputeProbeHost = {
  os: { platform: () => 'linux', arch: () => 'arm64', cpuModel: () => 'Cortex-A76' },
  fs: { list: () => [], read: () => '', exists: () => false, canOpen: () => false },
  coral: nodeCoralFs,
  nvidiaSmi: async () => null,
  windows: async () => ({ gpu: null, nvidia: null, npu: null, source: 'none' }),
}

/** A machine far larger than any real one, limited (or not) by its container. */
function memory(limit: string): UsableMemory {
  return readUsableMemory({
    platform: 'linux',
    totalBytes: () => 1024 * 1024 * 1024 * MB,
    readFile: (path) => {
      if (path === '/proc/self/cgroup') return '0::/\n'
      return path === '/sys/fs/cgroup/memory.max' ? limit : null
    },
  })
}

function scorer(reading: UsableMemory): PlatformScorer {
  return new PlatformScorer(undefined, null, undefined, null, computeHost, () => reading)
}

describe('PlatformScorer.probeHardware — available RAM within the container limit', () => {
  it('a 64 MB limit caps the reported available RAM, whatever the machine has free', async () => {
    const hardware = await scorer(memory(`${64 * MB}`)).probeHardware()
    expect(hardware.availableRAM_MB).toBe(64)
  })

  it('without a limit the measurement is reported as measured', async () => {
    const hardware = await scorer(memory('max')).probeHardware()
    expect(hardware.availableRAM_MB).toBeGreaterThan(64)
  })
})
