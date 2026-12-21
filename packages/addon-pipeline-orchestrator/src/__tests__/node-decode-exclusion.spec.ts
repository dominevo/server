/**
 * A node whose video decode produces no frames (planning#1424), end to end
 * through the orchestrator: the runner's journal is read on the load census,
 * the ledger judges it, and the verdict is ONE exclusion that every placement
 * path respects (rebalance and failover included), unless the node is the
 * only runner — then the cameras stay and the event says so.
 */
import { EventCategory, type IScopedLogger, type SystemEvent } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import PipelineOrchestratorAddon from '../index.js'
import {
  makeFakeBroker,
  makeFakeContext,
  makeFakeRunner,
  makeRunnerCameraConfig,
  wireRunnerToBroker,
} from './e2e-helpers.js'

interface LoggedLine {
  readonly level: 'info' | 'warn' | 'error'
  readonly message: string
  readonly tags: Readonly<Record<string, unknown>>
}

function makeRecordingLogger(lines: LoggedLine[]): IScopedLogger {
  const at =
    (level: LoggedLine['level']) =>
    (message: string, ctx?: { readonly tags?: Readonly<Record<string, unknown>> }): void => {
      lines.push({ level, message, tags: ctx?.tags ?? {} })
    }
  const logger: IScopedLogger = {
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    debug: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const EPOCH = 'boot-1'

function journal(headSeq: number, deviceIds: readonly number[], epoch = EPOCH) {
  return {
    epoch,
    headSeq,
    recent: deviceIds.map((deviceId, i) => ({
      seq: headSeq - deviceIds.length + 1 + i,
      deviceId,
      outcome: 'no-first-frame' as const,
      backend: 'vaapi',
    })),
  }
}

function decodeFailedEvents(captured: readonly SystemEvent[]): SystemEvent[] {
  return captured.filter((e) => e.category === EventCategory.PipelineNodeDecodeFailed)
}

describe('node decode exclusion (planning#1424)', () => {
  let addon: PipelineOrchestratorAddon

  afterEach(async () => {
    if (addon) await addon.shutdown()
  })

  async function boot(nodeIds: readonly string[], lines: LoggedLine[] = []) {
    const broker = makeFakeBroker('hub')
    const runners = new Map<string, ReturnType<typeof makeFakeRunner>>()
    for (const nodeId of nodeIds) {
      const runner = makeFakeRunner({ nodeId })
      runner.decodeOutcomes = { epoch: EPOCH, headSeq: 0, recent: [] }
      wireRunnerToBroker(broker, nodeId, runner)
      broker.addNode(nodeId)
      runners.set(nodeId, runner)
    }
    const made = makeFakeContext({
      addonConfig: { moleculerBroker: broker },
      initialGlobalSettings: { enabledNodes: [...nodeIds] },
      logger: makeRecordingLogger(lines),
    })
    addon = new PipelineOrchestratorAddon()
    await addon.initialize(made.ctx)
    for (const nodeId of nodeIds) {
      await addon.setAgentCapabilities({ agentNodeId: nodeId, detect: true })
    }
    // The first answer only seeds the position.
    await addon.getAgentLoad()
    return { broker, runners, captured: made.captured }
  }

  it('one event per episode, and the node leaves the candidate set', async () => {
    const lines: LoggedLine[] = []
    const { runners, captured } = await boot(['agent-a', 'agent-b'], lines)
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')

    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(1)
    expect(decodeFailedEvents(captured)[0]?.data).toMatchObject({
      nodeId: 'agent-a',
      couldNotExclude: false,
    })
    // L10: the node line and one line per camera, each with its own tag.
    expect(lines.some((l) => l.level === 'error' && l.tags['nodeId'] === 'agent-a')).toBe(true)
    expect(lines.filter((l) => l.tags['deviceId'] === 301)).not.toHaveLength(0)
    expect(lines.filter((l) => l.tags['deviceId'] === 302)).not.toHaveLength(0)

    // A later window of the same episode does not re-announce.
    runnerA.decodeOutcomes = journal(4, [303, 304])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(1)

    // H1: a placement never lands on the excluded node.
    for (const deviceId of [401, 402, 403]) {
      const result = await addon.dispatchCamera(makeRunnerCameraConfig(deviceId))
      expect(result.kind).toBe('assigned')
      expect(addon.getPipelineAssignment({ deviceId })?.agentNodeId).toBe('agent-b')
    }
  })

  it('H1: rebalance never places a camera on an excluded node', async () => {
    const { runners } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    for (const deviceId of [501, 502, 503, 504]) {
      await addon.dispatchCamera(makeRunnerCameraConfig(deviceId))
    }
    await addon.rebalance()
    for (const deviceId of [501, 502, 503, 504]) {
      expect(addon.getPipelineAssignment({ deviceId })?.agentNodeId).toBe('agent-b')
    }
  })

  it('a silent source (no-source-data) never excludes a node', async () => {
    const { runners, captured } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = {
      epoch: EPOCH,
      headSeq: 2,
      recent: [
        { seq: 1, deviceId: 301, outcome: 'no-source-data', backend: 'vaapi' },
        { seq: 2, deviceId: 302, outcome: 'no-source-data', backend: 'vaapi' },
      ],
    }
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(0)
  })

  it('H2: the only runner stays, the cameras are not churned, and the event says so', async () => {
    const lines: LoggedLine[] = []
    const { runners, captured } = await boot(['agent-a'], lines)
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    for (const deviceId of [601, 602]) {
      expect((await addon.dispatchCamera(makeRunnerCameraConfig(deviceId))).kind).toBe('assigned')
    }
    runnerA.decodeOutcomes = journal(2, [601, 602])
    await addon.getAgentLoad()

    expect(decodeFailedEvents(captured)).toHaveLength(1)
    expect(decodeFailedEvents(captured)[0]?.data).toMatchObject({
      nodeId: 'agent-a',
      couldNotExclude: true,
    })
    expect(lines.some((l) => l.level === 'error' && l.message.includes('only runner'))).toBe(true)
    expect(runnerA.attachedCameras.size).toBe(2)
    for (const deviceId of [601, 602]) {
      expect(addon.getPipelineAssignment({ deviceId })?.agentNodeId).toBe('agent-a')
    }
    // Still placeable: the node is not dropped from the candidate set.
    expect((await addon.dispatchCamera(makeRunnerCameraConfig(603))).kind).toBe('assigned')
  })

  it('M5: a node that went offline is readmitted at once, with a fresh start', async () => {
    const { broker, runners, captured } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(1)

    broker.removeNode('agent-a')
    wireRunnerToBroker(broker, 'agent-a', runnerA)
    broker.addNode('agent-a')
    // The returning node reports a journal that starts over; the same
    // two cameras failing again is a NEW episode, announced again.
    runnerA.decodeOutcomes = { epoch: EPOCH, headSeq: 0, recent: [] }
    await addon.getAgentLoad()
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(2)
  })
})
