import { describe, expect, it } from 'vitest'
import { supportNodeBenchmarkStart } from '../mcp/support-node-benchmark.js'
import { asProtectedTier, dryRunOf, gatedHub, writes } from './configure-fixtures.js'
import { noSessionContext } from './ops-fake-hub.js'

const ARGS = { nodeId: 'hub' }

const preflight = (over: object = {}): object => ({
  nodeId: 'hub',
  online: true,
  moving: [{ deviceId: 7, placedOnNode: true, pinnedToNode: false }],
  staying: [],
  estimatedDurationMs: 600_000,
  budgetMs: 2_700_000,
  phases: ['device', 'pipeline', 'decode'],
  steps: [],
  devices: [{ deviceKey: 'openvino:npu', modelIds: ['yolov9t-320'] }],
  headroom: { sessionsNow: 1, otherNodesCapacitySessions: null },
  refusals: [],
  canStart: true,
  ...over,
})

const answers = (pre: object = preflight()): { [path: string]: unknown } => ({
  'pipelineOrchestrator.getNodeBenchmarkCandidates': {
    nodeId: 'hub',
    reachable: true,
    devices: [
      {
        deviceKey: 'openvino:npu',
        enabled: true,
        available: true,
        suggested: ['yolov9t-320'],
        all: ['yolov9t-320'],
        currentModelId: null,
      },
    ],
    steps: [],
  },
  'pipelineOrchestrator.getNodeBenchmarkPreflight': pre,
  'pipelineOrchestrator.startNodeBenchmark': { kind: 'started', runId: 'run-1' },
})

const starts = (calls: readonly { readonly path: string }[]): number =>
  calls.filter((c) => c.path === 'pipelineOrchestrator.startNodeBenchmark').length

describe('support_node_benchmark_start', () => {
  it('answers no-session without a hub and refuses a non-admin credential', async () => {
    expect(await supportNodeBenchmarkStart(noSessionContext(), ARGS, undefined)).toMatchObject({
      status: 'no-session',
    })
    const ctx = await asProtectedTier(gatedHub(answers()).ctx)
    expect(await supportNodeBenchmarkStart(ctx, ARGS, undefined)).toMatchObject({
      status: 'refused',
    })
  })

  it('the preview shows the preflight, issues a token and starts nothing', async () => {
    const hub = gatedHub(answers())
    const view = dryRunOf(await supportNodeBenchmarkStart(hub.ctx, ARGS, undefined))
    expect(view.token).toBeDefined()
    expect(view.describe).toMatchObject({
      nodeId: 'hub',
      estimatedMinutes: 10,
      camerasLeavingTheNode: [7],
    })
    expect(JSON.stringify(view.describe)).toContain('slow')
    expect(writes(hub.calls)).toEqual([])
  })

  it('a preflight that cannot start is not confirmable', async () => {
    const hub = gatedHub(
      answers(
        preflight({
          canStart: false,
          refusals: [{ kind: 'benchmark-active', detail: 'one is running', overridable: false }],
        }),
      ),
    )
    const view = dryRunOf(await supportNodeBenchmarkStart(hub.ctx, ARGS, undefined))
    expect(view.token).toBeUndefined()
    expect(JSON.stringify(view.describe)).toContain('one is running')
  })

  it('the confirm with its token calls startNodeBenchmark once, and the token is spent', async () => {
    const hub = gatedHub(answers())
    const token = dryRunOf(await supportNodeBenchmarkStart(hub.ctx, ARGS, undefined)).token
    const done = await supportNodeBenchmarkStart(hub.ctx, ARGS, token)
    expect(JSON.stringify(done)).toContain('run-1')
    expect(starts(hub.calls)).toBe(1)
    const again = await supportNodeBenchmarkStart(hub.ctx, ARGS, token)
    expect(again).toMatchObject({ status: 'refused' })
    expect(starts(hub.calls)).toBe(1)
  })

  it('a foreign or changed-argument token is refused and starts nothing', async () => {
    const hub = gatedHub(answers())
    const token = dryRunOf(await supportNodeBenchmarkStart(hub.ctx, ARGS, undefined)).token
    expect(
      await supportNodeBenchmarkStart(hub.ctx, { nodeId: 'hub', deviceKey: 'cpu' }, token),
    ).toMatchObject({ status: 'refused' })
    expect(await supportNodeBenchmarkStart(hub.ctx, ARGS, 'not-a-token')).toMatchObject({
      status: 'refused',
    })
    expect(starts(hub.calls)).toBe(0)
  })
})
