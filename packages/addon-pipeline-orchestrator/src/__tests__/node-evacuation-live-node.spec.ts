/**
 * planning#1424: a node whose decode is wedged still ANSWERS, so evacuating it
 * is not a disconnect. `onDisconnect: 'leave-unassigned'` is about a node that
 * WENT AWAY; a live node that is merely broken ALWAYS hands its unpinned
 * cameras to a usable node, whatever that policy says. Pinned cameras honour
 * `pinnedOnDisconnect`. The load snapshot of a live node is kept (`dropNode` is
 * for a node that is gone), and the choice goes through the topology's
 * eligible set, so a second excluded node is never the target.
 */
import type {
  IEventBus,
  IReadinessRegistry,
  RunnerCameraConfig,
  RunnerLocalLoad,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { NodeLifecycleHandler, type NodeLifecycleHandlerDeps } from '../node-lifecycle-handler.js'
import { PlacementLedger } from '../placement-ledger.js'
import { makeRunnerCameraConfig, makeSilentLogger } from './e2e-helpers.js'

const eventBus: IEventBus = { emit: () => {}, subscribe: () => () => {} } as unknown as IEventBus
const NODE = 'mac-agent'

function load(nodeId: string, attachedCameras = 0): RunnerLocalLoad {
  return {
    nodeId,
    attachedCameras,
    activeCameras: 0,
    avgInferenceFps: 0,
    avgInferenceTimeMs: 0,
    queueDepthTotal: 0,
    devices: [],
    hardware: { hasGpu: false },
  }
}

interface HarnessOptions {
  readonly onDisconnect: 'leave-unassigned' | 'migrate'
  readonly pinnedOnDisconnect: 'leave-pinned' | 'unpin-and-migrate'
  /** The topology's answer; excluded nodes are simply absent from it. */
  readonly eligible?: readonly string[]
  /** What the census reports, in order — a lighter excluded node must lose to this list. */
  readonly loads?: readonly RunnerLocalLoad[]
  /** The candidates as if no node were decode-excluded; defaults to `eligible`. */
  readonly eligibleIgnoringDecode?: readonly string[]
  readonly onReconnect?: 'restore' | 'rebalance'
}

function harness(opts: HarnessOptions) {
  const ledger = new PlacementLedger({ eventBus, logger: makeSilentLogger() })
  const config: RunnerCameraConfig = makeRunnerCameraConfig(1)
  const pinnedConfig: RunnerCameraConfig = makeRunnerCameraConfig(2)
  ledger.seedAssignment(1, {
    deviceId: 1,
    agentNodeId: NODE,
    pinned: false,
    reason: 'capacity',
    assignedAt: 0,
  })
  ledger.seedAssignment(2, {
    deviceId: 2,
    agentNodeId: NODE,
    pinned: true,
    reason: 'manual',
    assignedAt: 0,
  })
  ledger.setConfig(1, config)
  ledger.setConfig(2, pinnedConfig)
  const detachOn = vi.fn(async (_nodeId: string, _deviceId: number) => {})
  const attachOn = vi.fn(async (_nodeId: string, _config: RunnerCameraConfig) => {})
  const dropNode = vi.fn()
  const writeDeviceStore = vi.fn(async (_deviceId: number, _patch: Record<string, unknown>) => {})
  const loads = opts.loads ?? [load(NODE, 2), load('node-b'), load('node-c', 1)]
  const eligible = opts.eligible ?? ['node-b', 'node-c']
  const deps = {
    ledger,
    detachOn,
    attachOn,
    writeDeviceStore,
    loadService: { dropNode, collectAgentLoad: async () => loads.map((l) => ({ ...l })) },
    topology: {
      detectionEligibleNodes: () => eligible,
      detectionEligibleNodesIgnoringDecodeExclusion: () => opts.eligibleIgnoringDecode ?? eligible,
    },
    settingsStore: { buildNodeCaps: async () => ({}), buildNodeWeights: async () => ({}) },
    failoverPolicy: () => ({
      onDisconnect: opts.onDisconnect,
      pinnedOnDisconnect: opts.pinnedOnDisconnect,
      onReconnect: opts.onReconnect ?? 'rebalance',
    }),
    schedulePendingRetry: () => {},
    isSessionCamera: () => false,
    deregisterSession: () => {},
    logger: makeSilentLogger(),
    eventBus,
    localNodeId: () => 'hub',
    sharedRegistry: {} as unknown as IReadinessRegistry,
  } as unknown as NodeLifecycleHandlerDeps
  return {
    handler: new NodeLifecycleHandler(deps),
    ledger,
    detachOn,
    attachOn,
    dropNode,
    writeDeviceStore,
  }
}

describe('handleNodeDisconnect — evacuating a live node', () => {
  for (const onDisconnect of ['leave-unassigned', 'migrate'] as const) {
    it(`${onDisconnect}: an unpinned camera is detached and re-homed on a usable node, the snapshot is kept`, async () => {
      const h = harness({ onDisconnect, pinnedOnDisconnect: 'leave-pinned' })
      await h.handler.handleNodeDisconnect(NODE, { evacuation: 'live-node' })
      expect(h.detachOn).toHaveBeenCalledWith(NODE, 1)
      expect(h.attachOn).toHaveBeenCalledTimes(1)
      expect(h.attachOn.mock.calls[0]?.[0]).toBe('node-b')
      expect(h.ledger.getAssignment(1)?.agentNodeId).toBe('node-b')
      expect(h.ledger.getAssignment(1)?.reason).toBe('failover')
      expect(h.dropNode).not.toHaveBeenCalled()
    })
  }

  it('leave-pinned: a pinned camera stays where it is', async () => {
    const h = harness({ onDisconnect: 'leave-unassigned', pinnedOnDisconnect: 'leave-pinned' })
    await h.handler.handleNodeDisconnect(NODE, { evacuation: 'live-node' })
    expect(h.ledger.getAssignment(2)?.agentNodeId).toBe(NODE)
    expect(h.detachOn).not.toHaveBeenCalledWith(NODE, 2)
    expect(h.writeDeviceStore).not.toHaveBeenCalled()
  })

  it('unpin-and-migrate: a pinned camera is unpinned and re-homed too', async () => {
    const h = harness({ onDisconnect: 'leave-unassigned', pinnedOnDisconnect: 'unpin-and-migrate' })
    await h.handler.handleNodeDisconnect(NODE, { evacuation: 'live-node' })
    expect(h.writeDeviceStore).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ pipelineNodeId: 'auto' }),
    )
    expect(h.detachOn).toHaveBeenCalledWith(NODE, 2)
    expect(h.ledger.getAssignment(2)?.agentNodeId).not.toBe(NODE)
  })

  it('H1: the target comes from the topology eligible set — a lighter excluded node is never chosen', async () => {
    // node-b is the lightest but not eligible (decode-excluded); node-c is.
    const h = harness({
      onDisconnect: 'leave-unassigned',
      pinnedOnDisconnect: 'leave-pinned',
      eligible: ['node-c'],
    })
    await h.handler.handleNodeDisconnect(NODE, { evacuation: 'live-node' })
    expect(h.attachOn.mock.calls.map((c) => c[0])).toEqual(['node-c'])
  })

  it('a node that is gone is not detached from and loses its snapshot (leave-unassigned)', async () => {
    const h = harness({ onDisconnect: 'leave-unassigned', pinnedOnDisconnect: 'leave-pinned' })
    await h.handler.handleNodeDisconnect(NODE)
    expect(h.detachOn).not.toHaveBeenCalled()
    expect(h.attachOn).not.toHaveBeenCalled()
    expect(h.dropNode).toHaveBeenCalledWith(NODE)
  })
})

describe('handleNodeConnect — restore on a node that is still decode-excluded', () => {
  it('leaves the cameras alone: the node is out of placement, it is not "without a frame source"', async () => {
    const h = harness({
      onDisconnect: 'migrate',
      pinnedOnDisconnect: 'leave-pinned',
      onReconnect: 'restore',
      eligible: ['node-b'],
      eligibleIgnoringDecode: ['node-b', NODE],
    })
    await h.handler.handleNodeConnect(NODE)
    expect(h.ledger.getPendingReason(2)).toBeUndefined()
    expect(h.ledger.getPendingReason(1)).toBeUndefined()
    expect(h.attachOn).not.toHaveBeenCalled()
  })

  it('a node that is not eligible for any other reason is still marked no-frame-source', async () => {
    const h = harness({
      onDisconnect: 'migrate',
      pinnedOnDisconnect: 'leave-pinned',
      onReconnect: 'restore',
      eligible: ['node-b'],
    })
    await h.handler.handleNodeConnect(NODE)
    expect(h.ledger.getPendingReason(2)).toBe('no-frame-source')
  })
})
