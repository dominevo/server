/**
 * planning#1424: the decode exclusion lives in `detectionEligibleNodes`, so
 * every placement path that asks it (dispatch, rebalance, failover, load-shed,
 * node-stress) respects it. A camera is never made blind by it: when every
 * candidate is excluded the list is kept whole.
 */
import type { IEventBus, IScopedLogger, LogTags } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NodeTopologyService } from '../node-topology.js'

const logger: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: (_scope: string) => logger,
  withTags: (_tags: LogTags) => logger,
}
const eventBus: IEventBus = { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] }

async function topologyWith(excluded: ReadonlySet<string>): Promise<NodeTopologyService> {
  const topology = new NodeTopologyService({
    readAgentSettingsMap: async () => ({}),
    eventBus,
    logger,
    localNodeId: () => 'hub',
    addonId: () => 'pipeline-orchestrator',
    isDecodeExcluded: (nodeId) => excluded.has(nodeId),
  })
  topology.addKnownRunnerNode('agent-a')
  topology.addKnownRunnerNode('agent-b')
  await topology.refreshNodeCapabilities()
  return topology
}

describe('NodeTopologyService — decode exclusion', () => {
  it('drops an excluded node from the eligible set', async () => {
    const topology = await topologyWith(new Set(['agent-a']))
    expect([...topology.detectionEligibleNodes()].sort()).toEqual(['agent-b', 'hub'])
    expect([...topology.detectionEligibleNodesIgnoringDecodeExclusion()].sort()).toEqual([
      'agent-a',
      'agent-b',
      'hub',
    ])
  })

  it('keeps the list whole when every candidate is excluded', async () => {
    const topology = await topologyWith(new Set(['hub', 'agent-a', 'agent-b']))
    expect([...topology.detectionEligibleNodes()].sort()).toEqual(['agent-a', 'agent-b', 'hub'])
  })
})
