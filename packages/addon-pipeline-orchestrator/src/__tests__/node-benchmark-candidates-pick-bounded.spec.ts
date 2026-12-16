/**
 * The benchmark page's devices card waits on `getNodeBenchmarkCandidates`. Auto tune's pick is only
 * a hint (it orders the suggestions), so a pick that never answers must not hold the devices back.
 */
import type { IScopedLogger, NodeInferenceDevices } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readNodeBenchmarkCandidates } from '../node-benchmark/node-benchmark-reads'

const lines: string[] = []
const logger: Partial<IScopedLogger> = {
  debug: (m: string) => void lines.push(m),
  info: (m: string) => void lines.push(m),
  warn: (m: string) => void lines.push(m),
  error: (m: string) => void lines.push(m),
}
logger.withTags = () => logger as IScopedLogger

const DEVICES: NodeInferenceDevices = {
  nodeId: 'hub',
  reachable: true,
  devices: [],
}

beforeEach(() => {
  vi.useFakeTimers()
  lines.length = 0
})
afterEach(() => vi.useRealTimers())

describe('readNodeBenchmarkCandidates', () => {
  it('answers when Auto tune never returns its pick, and says so', async () => {
    const answer = readNodeBenchmarkCandidates({
      nodeId: 'hub',
      readDevices: () => Promise.resolve(DEVICES),
      readCatalog: () => Promise.resolve(null),
      autoTunePicks: () => new Promise(() => undefined),
      logger: logger as IScopedLogger,
    })
    await vi.advanceTimersByTimeAsync(20_000)
    await expect(answer).resolves.toMatchObject({ nodeId: 'hub', reachable: true })
    expect(lines.some((l) => l.includes('Auto tune pick'))).toBe(true)
  })
})
