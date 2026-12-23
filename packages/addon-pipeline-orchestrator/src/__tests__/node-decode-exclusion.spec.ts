/**
 * A node whose video decode produces no frames (planning#1424), end to end
 * through the orchestrator: the runner's journal is read on the load census,
 * the ledger judges it, and the verdict is ONE exclusion that every placement
 * path respects (rebalance and failover included), unless the node is the
 * only runner — then the cameras stay and the event says so.
 */
import { EventCategory, type IScopedLogger, type SystemEvent } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PipelineOrchestratorAddon from '../index.js'
import { NodePlacementHealth } from '../node-placement-health.js'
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
    vi.restoreAllMocks()
    if (addon) await addon.shutdown()
  })

  async function boot(
    nodeIds: readonly string[],
    lines: LoggedLine[] = [],
    options: {
      /** What the settings store already holds (a restart). */
      readonly stored?: Record<string, unknown>
      /** Make every read of the stored episodes throw while this returns true. */
      readonly storeDown?: () => boolean
      /** Skip the first census, which only seeds the journal positions. */
      readonly seed?: boolean
    } = {},
  ) {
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
    const storeDown = options.storeDown
    if (storeDown) {
      // While the store is down the episode restore reports it could not read them
      // (the class specs cover the read failing itself, with its log line).
      const restore = NodePlacementHealth.prototype.restore
      vi.spyOn(NodePlacementHealth.prototype, 'restore').mockImplementation(async function (
        this: NodePlacementHealth,
      ) {
        if (storeDown()) return false
        return await restore.call(this)
      })
      made.store.global['placementEpisodes'] = options.stored
    } else if (options.stored !== undefined) {
      made.store.global['placementEpisodes'] = options.stored
    }
    addon = new PipelineOrchestratorAddon()
    await addon.initialize(made.ctx)
    for (const nodeId of nodeIds) {
      await addon.setAgentCapabilities({ agentNodeId: nodeId, detect: true })
    }
    // The first answer only seeds the position.
    if (options.seed !== false) await addon.getAgentLoad()
    return { broker, runners, captured: made.captured, store: made.store }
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

  it('a node that could not be excluded is never announced as re-admitted', async () => {
    const lines: LoggedLine[] = []
    const { runners } = await boot(['agent-a'], lines)
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [601, 602])
    await addon.getAgentLoad()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3 * 60_000 })
    try {
      await addon.getAgentLoad()
    } finally {
      vi.useRealTimers()
    }
    expect(lines.some((l) => l.message.includes('exclusion window ended'))).toBe(false)
  })

  it('an excluded node IS announced as re-admitted when its window ends', async () => {
    const lines: LoggedLine[] = []
    const { runners } = await boot(['agent-a', 'agent-b'], lines)
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3 * 60_000 })
    try {
      await addon.getAgentLoad()
    } finally {
      vi.useRealTimers()
    }
    expect(lines.some((l) => l.message.includes('exclusion window ended'))).toBe(true)
  })

  it('M5: a node that blinks offline is readmitted at once but keeps its episode: no second notice, the next window is longer', async () => {
    const { broker, runners, captured } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(1)

    broker.removeNode('agent-a')
    wireRunnerToBroker(broker, 'agent-a', runnerA)
    broker.addNode('agent-a')
    // Back in placement at once, the episode still open.
    const health = await addon.getNodePlacementHealth()
    expect(health?.[0]?.issues[0]).toMatchObject({
      kind: 'decode-failed',
      step: 1,
      excluded: false,
    })
    // The same journal read again, and then one more failing camera: step 2, not announced again.
    runnerA.decodeOutcomes = journal(3, [303])
    await addon.getAgentLoad()
    runnerA.decodeOutcomes = journal(4, [304])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(1)
    const later = await addon.getNodePlacementHealth()
    expect(later?.[0]?.issues[0]).toMatchObject({ step: 2 })
  })

  it('a restarted runner (new journal epoch) re-admits the node, keeps the step and announces nothing again', async () => {
    const { runners, captured } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    runnerA.decodeOutcomes = { epoch: 'boot-2', headSeq: 0, recent: [] }
    await addon.getAgentLoad()
    expect(await addon.getNodePlacementHealth()).toMatchObject([
      { nodeId: 'agent-a', issues: [{ step: 1, excluded: false }] },
    ])
    // The window ended with the re-admit: the badge does not show a future end.
    const [afterRestart] = (await addon.getNodePlacementHealth()) ?? []
    expect(
      afterRestart?.issues[0]?.kind === 'decode-failed' && afterRestart.issues[0].until,
    ).toBeLessThanOrEqual(Date.now())
    runnerA.decodeOutcomes = journal(2, [303], 'boot-2')
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(1)
    expect(await addon.getNodePlacementHealth()).toMatchObject([
      { issues: [{ step: 2, excluded: true }] },
    ])
  })

  it('a new journal epoch is read from its start: a first frame written before the first census closes the episode', async () => {
    const { runners } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    runnerA.decodeOutcomes = {
      epoch: 'boot-2',
      headSeq: 1,
      recent: [{ seq: 1, deviceId: 301, outcome: 'first-frame', backend: 'vaapi' }],
    }
    await addon.getAgentLoad()
    expect(await addon.getNodePlacementHealth()).toEqual([])
  })

  it('runner ready, then a first frame before the next census: the episode closes, the next failure is a new one', async () => {
    const { broker, runners, captured } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(1)

    broker.removeNode('agent-a')
    wireRunnerToBroker(broker, 'agent-a', runnerA)
    broker.addNode('agent-a')
    // Written after the runner was ready and before any census read it.
    runnerA.decodeOutcomes = {
      epoch: EPOCH,
      headSeq: 3,
      recent: [
        ...journal(2, [301, 302]).recent,
        { seq: 3, deviceId: 301, outcome: 'first-frame', backend: 'vaapi' },
      ],
    }
    await addon.getAgentLoad()
    expect(await addon.getNodePlacementHealth()).toEqual([])

    // The episode really ended: two failing cameras are announced again.
    runnerA.decodeOutcomes = {
      epoch: EPOCH,
      headSeq: 5,
      recent: [
        { seq: 4, deviceId: 303, outcome: 'no-first-frame', backend: 'vaapi' },
        { seq: 5, deviceId: 304, outcome: 'no-first-frame', backend: 'vaapi' },
      ],
    }
    await addon.getAgentLoad()
    expect(decodeFailedEvents(captured)).toHaveLength(2)
  })

  it('a store that could not be read is not folded into an empty ledger: no second notice once it can be', {
    timeout: 60_000,
  }, async () => {
    const first = await boot(['agent-a', 'agent-b'])
    const runnerOne = first.runners.get('agent-a')
    if (!runnerOne) throw new Error('runner missing')
    runnerOne.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(first.captured)).toHaveLength(1)
    const stored = first.store.global['placementEpisodes']
    expect(stored).toBeDefined()
    await addon.shutdown()

    // The orchestrator restarts while its settings store is down.
    let down = true
    const lines: LoggedLine[] = []
    const second = await boot(['agent-a', 'agent-b'], lines, {
      stored: JSON.parse(JSON.stringify(stored)),
      storeDown: () => down,
      seed: false,
    })
    const runnerTwo = second.runners.get('agent-a')
    if (!runnerTwo) throw new Error('runner missing')
    // More failing cameras since the stored position.
    runnerTwo.decodeOutcomes = journal(6, [303, 304])
    await addon.getAgentLoad()
    expect(decodeFailedEvents(second.captured)).toHaveLength(0)
    expect(await addon.getNodePlacementHealth()).toBeNull()

    // The store answers again: the waiting census is folded against the stored episode.
    down = false
    await addon.getAgentLoad()
    await vi.waitFor(async () => expect(await addon.getNodePlacementHealth()).not.toBeNull(), {
      timeout: 10_000,
    })
    expect(decodeFailedEvents(second.captured)).toHaveLength(0)
    expect(await addon.getNodePlacementHealth()).toMatchObject([
      { nodeId: 'agent-a', issues: [{ kind: 'decode-failed', step: 1 }] },
    ])
  })

  it('the node placement health read names the excluded node, its window and its cameras', async () => {
    const { runners } = await boot(['agent-a', 'agent-b'])
    const runnerA = runners.get('agent-a')
    if (!runnerA) throw new Error('runner missing')
    expect(await addon.getNodePlacementHealth()).toEqual([])
    runnerA.decodeOutcomes = journal(2, [301, 302])
    await addon.getAgentLoad()
    const health = await addon.getNodePlacementHealth()
    expect(health).toHaveLength(1)
    expect(health?.[0]).toMatchObject({
      nodeId: 'agent-a',
      issues: [{ kind: 'decode-failed', excluded: true, step: 1, deviceIds: [301, 302] }],
    })
  })
})
