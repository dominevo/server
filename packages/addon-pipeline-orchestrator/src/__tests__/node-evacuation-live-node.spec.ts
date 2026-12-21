/**
 * planning#1424: a node whose decode is wedged still ANSWERS, so evacuating it
 * is not a disconnect. Its cameras are released from it (a best-effort detach)
 * and re-homed, and its load snapshot is kept — `dropNode` is for a node that
 * is gone.
 */
import type { IEventBus, IReadinessRegistry } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { NodeLifecycleHandler, type NodeLifecycleHandlerDeps } from '../node-lifecycle-handler.js'
import { PlacementLedger } from '../placement-ledger.js'
import { makeSilentLogger } from './e2e-helpers.js'

const eventBus = { emit: () => {}, subscribe: () => () => {} } as unknown as IEventBus
const NODE = 'mac-agent'

function harness() {
  const ledger = new PlacementLedger({ eventBus, logger: makeSilentLogger() })
  for (const deviceId of [1, 2]) {
    ledger.seedAssignment(deviceId, {
      deviceId,
      agentNodeId: NODE,
      pinned: false,
      reason: 'capacity',
      assignedAt: 0,
    })
  }
  const detachOn = vi.fn(async () => {})
  const dropNode = vi.fn()
  const deps = {
    ledger,
    detachOn,
    loadService: { dropNode },
    failoverPolicy: () => ({
      onDisconnect: 'leave-unassigned',
      pinnedOnDisconnect: 'leave-pinned',
      onReconnect: 'rebalance',
    }),
    isSessionCamera: () => false,
    deregisterSession: () => {},
    logger: makeSilentLogger(),
    eventBus,
    localNodeId: () => 'hub',
    sharedRegistry: {} as unknown as IReadinessRegistry,
  } as unknown as NodeLifecycleHandlerDeps
  return { handler: new NodeLifecycleHandler(deps), ledger, detachOn, dropNode }
}

describe('handleNodeDisconnect — evacuating a live node', () => {
  it('detaches every camera from the node and keeps its load snapshot', async () => {
    const h = harness()
    await h.handler.handleNodeDisconnect(NODE, { evacuation: 'live-node' })
    expect(h.detachOn.mock.calls.map((c) => c as unknown[])).toEqual([
      [NODE, 1],
      [NODE, 2],
    ])
    expect(h.ledger.listAssignedDeviceIds()).toEqual([])
    expect(h.dropNode).not.toHaveBeenCalled()
  })

  it('a node that is gone is not detached from and loses its snapshot', async () => {
    const h = harness()
    await h.handler.handleNodeDisconnect(NODE)
    expect(h.detachOn).not.toHaveBeenCalled()
    expect(h.dropNode).toHaveBeenCalledWith(NODE)
  })
})
