import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readUsableMemory, type UsableMemory } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import {
  DECODE_BUDGET_MAX_MB,
  DECODE_BUDGET_MIN_MB,
  derivedDecodeBudgetMb,
  resolveNodeDecodeLimits,
} from '../node-decode-budget.js'

const MB = 1024 * 1024

/** A node with `totalMb` of RAM and, when given, a container limit of `limitMb`. */
function machine(totalMb: number, limitMb?: number): UsableMemory {
  return readUsableMemory({
    platform: 'linux',
    totalBytes: () => totalMb * MB,
    constrainedBytes: () => 0,
    readFile: (path) => {
      if (path === '/proc/self/cgroup') return '0::/\n'
      if (path === '/sys/fs/cgroup/memory.max')
        return limitMb === undefined ? 'max' : `${limitMb * MB}`
      return null
    },
  })
}

const BASE = {
  clusterBudgetMb: 8192,
  clusterMaxWorkers: 8,
  defaultBudgetMb: 8192,
  defaultMaxWorkers: 8,
}

describe('resolveNodeDecodeLimits — one number per NODE, not per cluster', () => {
  it("a 16 GB Mac on the shipped defaults gets half its RAM, not the hub's 8192", () => {
    const r = resolveNodeDecodeLimits({ ...BASE, node: {}, memory: machine(16_384) })
    expect(r).toMatchObject({
      budgetMb: 8192,
      budgetSource: 'derived',
      maxWorkers: 8,
      maxWorkersSource: 'cluster',
    })
    const hub = resolveNodeDecodeLimits({ ...BASE, node: {}, memory: machine(65_536) })
    expect(hub.budgetMb).toBe(DECODE_BUDGET_MAX_MB)
    expect(hub.budgetSource).toBe('derived')
  })

  it('the derivation is clamped — a tiny node still decodes, a huge one does not get everything', () => {
    expect(derivedDecodeBudgetMb(2_048)).toBe(DECODE_BUDGET_MIN_MB)
    expect(derivedDecodeBudgetMb(262_144)).toBe(DECODE_BUDGET_MAX_MB)
    expect(derivedDecodeBudgetMb(8_192)).toBe(4_096)
  })

  it('a cluster value the operator MOVED wins over the derivation, on every node', () => {
    const r = resolveNodeDecodeLimits({
      ...BASE,
      clusterBudgetMb: 6000,
      node: {},
      memory: machine(65_536),
    })
    expect(r.budgetMb).toBe(6000)
    expect(r.budgetSource).toBe('cluster')
  })

  it("the node's own setting wins over both, for the budget and for the worker cap", () => {
    const r = resolveNodeDecodeLimits({
      ...BASE,
      clusterBudgetMb: 6000,
      node: { decodeBudgetMb: 5000, maxLiveDecodeWorkers: 5 },
      memory: machine(16_384),
    })
    expect(r).toMatchObject({
      budgetMb: 5000,
      budgetSource: 'node',
      maxWorkers: 5,
      maxWorkersSource: 'node',
    })
  })
})

describe('resolveNodeDecodeLimits — the share is of what the process may USE', () => {
  it('a node limited to 11 GB on a 27 GB machine derives from the limit, not the machine', () => {
    const r = resolveNodeDecodeLimits({ ...BASE, node: {}, memory: machine(27_859, 11_264) })
    expect(r.budgetSource).toBe('derived')
    expect(r.budgetMb).toBe(5_632)
    expect(r.memory.decidedBy).toBe('container-limit')
  })

  it('a limit above the machine changes nothing', () => {
    const r = resolveNodeDecodeLimits({ ...BASE, node: {}, memory: machine(16_384, 65_536) })
    expect(r.budgetMb).toBe(8_192)
    expect(r.memory.decidedBy).toBe('machine-total')
  })

  it("the operator's own budget still wins inside a limited container", () => {
    const memory = machine(27_859, 11_264)
    const node = resolveNodeDecodeLimits({ ...BASE, node: { decodeBudgetMb: 9000 }, memory })
    expect(node).toMatchObject({ budgetMb: 9000, budgetSource: 'node' })
    const cluster = resolveNodeDecodeLimits({ ...BASE, clusterBudgetMb: 6000, node: {}, memory })
    expect(cluster).toMatchObject({ budgetMb: 6000, budgetSource: 'cluster' })
  })

  it('the limits carry the memory reading they were derived from, for the log line', () => {
    const memory = machine(27_859, 11_264)
    expect(resolveNodeDecodeLimits({ ...BASE, node: {}, memory }).memory).toBe(memory)
  })
})

describe('the runner feeds the budget from the usable-memory reader', () => {
  // The resolver is pure: what makes a limited node safe is the runner handing it the
  // reading. `os.totalmem()` in the runner is the fault this file exists for.
  const runner = readFileSync(
    fileURLToPath(new URL('../../pipeline-runner/index.ts', import.meta.url)),
    'utf8',
  )

  it('reads memory through createUsableMemoryReader and never from os.totalmem()', () => {
    expect(runner).toContain('memory: this.readUsableMemory()')
    expect(runner).toContain('createUsableMemoryReader(')
    expect(runner).not.toMatch(/\bos\.totalmem\(/)
  })

  it('every "node decode limits in force" line carries both numbers and the decider', () => {
    const lines = runner.split("'node decode limits in force'").slice(1)
    expect(lines).toHaveLength(2)
    for (const after of lines) {
      expect(after.slice(0, 600)).toMatch(
        /\.\.\.usableMemoryLogMeta\((decodeLimits|limits)\.memory\)/,
      )
    }
  })
})
