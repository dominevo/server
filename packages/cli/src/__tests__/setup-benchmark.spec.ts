import { describe, expect, it } from 'vitest'
import { proposeBenchmarks } from '../mcp/setup-benchmark.js'
import type { NodeCapacity } from '../onboarding/facts.js'

const half: NodeCapacity = {
  nodeId: 'hub',
  detection: { maxSessions: 9 },
  decode: null,
  capacity: null,
  limitedBy: null,
  complete: false,
}

describe('proposeBenchmarks: the node benchmark', () => {
  it('names a node whose benchmark is incomplete, the missing plane, and where to run it', () => {
    const proposal = proposeBenchmarks([], [half])
    expect(proposal.measure).toEqual([])
    expect(proposal.nodeBenchmarkIncomplete).toEqual([
      {
        nodeId: 'hub',
        missing: ['decode'],
        how: expect.stringContaining('support_node_benchmark_start'),
      },
    ])
  })

  it('a complete node is not listed', () => {
    const complete: NodeCapacity = {
      ...half,
      decode: {
        maxStreams: 4,
        profile: { width: 1, height: 1, fps: 1, codec: 'h264' },
        hardware: true,
        decoder: 'vaapi',
      },
      capacity: 4,
      limitedBy: 'decode',
      complete: true,
    }
    const proposal = proposeBenchmarks([], [complete])
    expect(proposal.nodeBenchmarkIncomplete).toEqual([])
    expect(proposal.nodeCapacity).toEqual([
      {
        nodeId: 'hub',
        plannedCameras: 2,
        measuredLimit: 4,
        label: 'planned 2 camera(s) (measured limit 4)',
      },
    ])
  })
})
