/**
 * planning#1435 — a camera pinned to a node the placement filter dropped (no
 * usable inference device) is never re-homed, and it waits under a NAMED reason:
 * `no-eligible-device:<node>`, not the balancer's misleading `no-frame-source`.
 * The warning is said once per change, not on every dispatch and retry.
 */
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import PipelineOrchestratorAddon from '../index.js'
import type { PendingReason } from '../placement-ledger.js'
import {
  makeFakeBroker,
  makeFakeContext,
  makeFakeRunner,
  makeRunnerCameraConfig,
  makeSilentLogger,
  wireRunnerToBroker,
} from './e2e-helpers.js'

const PINNED = 'agent'

class TestOrchestrator extends PipelineOrchestratorAddon {
  readonly unusable = new Set<string>()
  override isNodeInferenceUsable(nodeId: string): boolean {
    return !this.unusable.has(nodeId)
  }
  peekPendingReason(deviceId: number): PendingReason | undefined {
    return this.ledger?.getPendingReason(deviceId)
  }
}

describe('a camera pinned to a node with no usable inference device', () => {
  let addon: TestOrchestrator

  afterEach(async () => {
    await addon.shutdown()
  })

  async function setup() {
    const warns: Array<{ message: string; nodeId: unknown }> = []
    const logger: IScopedLogger = {
      ...makeSilentLogger(),
      warn: (message: string, ctx?: { tags?: Record<string, unknown> }) => {
        warns.push({ message, nodeId: ctx?.tags?.['nodeId'] })
      },
    }
    const capturing: IScopedLogger = {
      ...logger,
      withTags: () => capturing,
      child: () => capturing,
    }
    const broker = makeFakeBroker('hub')
    const hubRunner = makeFakeRunner({ nodeId: 'hub' })
    wireRunnerToBroker(broker, 'hub', hubRunner)
    const agentRunner = makeFakeRunner({ nodeId: PINNED })
    wireRunnerToBroker(broker, PINNED, agentRunner)
    broker.addNode(PINNED)
    const { ctx } = makeFakeContext({
      addonConfig: { moleculerBroker: broker },
      initialGlobalSettings: { enabledNodes: ['hub', PINNED] },
      logger: capturing,
    })
    addon = new TestOrchestrator()
    await addon.initialize(ctx)
    await ctx.settings!.writeDeviceStore(104, { pipelineNodeId: PINNED })
    addon.unusable.add(PINNED)
    return { warns, hubRunner, agentRunner }
  }

  it('stays pending under the named reason, is never re-homed, and warns once', async () => {
    const { warns, hubRunner, agentRunner } = await setup()

    const first = await addon.dispatchCamera(makeRunnerCameraConfig(104))
    const second = await addon.dispatchCamera(makeRunnerCameraConfig(104))

    expect(first).toMatchObject({ kind: 'pending' })
    expect(second).toMatchObject({ kind: 'pending' })
    expect(addon.peekPendingReason(104)).toBe(`no-eligible-device:${PINNED}`)
    expect(hubRunner.attachedCameras.has(104)).toBe(false)
    expect(agentRunner.attachedCameras.has(104)).toBe(false)
    expect(warns.filter((w) => w.message.startsWith('pinned node has no usable'))).toHaveLength(1)
  })
})
