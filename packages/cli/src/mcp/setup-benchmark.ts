/**
 * `setup_benchmark` (read): the node benchmark and the detector-latency status
 * per node x device, in one answer. It composes two tools that already exist —
 * `support_benchmark_status` (the hub's own node benchmark) and
 * `ops_accelerators` (which node x device cells the Auto-tune latency table
 * holds) — and adds the proposal: which cells to measure next. The measurement
 * itself is `support_benchmark_run`, already gated; there is no second writer.
 */
import { z } from 'zod'
import { capacityLabel, plannedCameras } from '../onboarding/capacity-label.js'
import { NodeCapacitySchema, type NodeCapacity } from '../onboarding/facts.js'
import type { McpContext } from './context.js'
import type { NoSessionResult, RefusedResult } from './ops-hub.js'
import { readQuery, withHub } from './ops-hub.js'
import type { NodeAccelerators } from '@dominevo/types'
import { readAccelerators } from './accelerator-read.js'
import {
  supportBenchmarkStatus,
  BENCHMARK_RUN_TOOL,
  type BenchmarkStatusResult,
} from './support-benchmark.js'

export interface BenchmarkTarget {
  readonly tool: typeof BENCHMARK_RUN_TOOL
  readonly nodeId: string
  readonly deviceKey: string
  readonly reason: string
}

/** A node whose node benchmark did not measure both planes: the Admin UI runs it, no tool does. */
export interface IncompleteNodeBenchmark {
  readonly nodeId: string
  readonly missing: readonly ('decode' | 'detection')[]
  readonly how: string
}

const NODE_BENCHMARK_HOW =
  'Start it with support_node_benchmark_start (preview, then confirm), or in Admin UI → Benchmark → Node benchmark. support_benchmark_run measures detector latency only and does not complete it.'

/** A node whose benchmark measured both planes: what Auto tune plans next to the raw limit. */
export interface NodeCapacityLine {
  readonly nodeId: string
  readonly plannedCameras: number
  readonly measuredLimit: number
  readonly label: string
}

export interface SetupBenchmarkResult {
  readonly status: 'ok'
  readonly run: BenchmarkStatusResult['run']
  readonly storedResults: BenchmarkStatusResult['storedResults']
  readonly nodes: readonly NodeAccelerators[]
  readonly proposal: {
    readonly measure: readonly BenchmarkTarget[]
    /** Measured capacity per complete node, both numbers. */
    readonly nodeCapacity: readonly NodeCapacityLine[]
    /** Nodes whose node benchmark is incomplete (capacity verdict `complete: false`). */
    readonly nodeBenchmarkIncomplete: readonly IncompleteNodeBenchmark[]
    readonly notes: readonly string[]
  }
  readonly unavailable: { readonly [part: string]: string }
}

/** Pure: the cells worth measuring — a usable device whose latency row is not measured. */
export function proposeBenchmarks(
  nodes: readonly NodeAccelerators[],
  capacity: readonly NodeCapacity[] = [],
): SetupBenchmarkResult['proposal'] {
  const nodeCapacity: NodeCapacityLine[] = capacity.flatMap((c) =>
    c.complete && c.capacity !== null
      ? [
          {
            nodeId: c.nodeId,
            plannedCameras: plannedCameras(c.capacity),
            measuredLimit: c.capacity,
            label: capacityLabel(c.capacity),
          },
        ]
      : [],
  )
  const nodeBenchmarkIncomplete: IncompleteNodeBenchmark[] = capacity
    .filter((c) => !c.complete)
    .map((c) => ({
      nodeId: c.nodeId,
      missing: [
        ...(c.decode === null ? (['decode'] as const) : []),
        ...(c.detection === null ? (['detection'] as const) : []),
      ],
      how: NODE_BENCHMARK_HOW,
    }))
  const measure: BenchmarkTarget[] = []
  const notes: string[] = []
  for (const node of nodes) {
    if (!node.online) {
      notes.push(`${node.nodeId}: offline`)
      continue
    }
    if (node.devices === null) {
      notes.push(`${node.nodeId}: devices could not be read, nothing proposed`)
      continue
    }
    for (const d of node.devices) {
      if (!d.available || d.exclusion !== null) continue
      if (d.benchmark === null) {
        notes.push(
          `${node.nodeId} ${d.key}: hardware class unknown, cannot tell whether it is measured`,
        )
        continue
      }
      if (d.benchmark.state === 'measured') continue
      measure.push({
        tool: BENCHMARK_RUN_TOOL,
        nodeId: node.nodeId,
        deviceKey: d.key,
        reason:
          d.benchmark.state === 'estimated-only'
            ? 'the latency table has only estimates for this hardware class'
            : 'no latency cell for this hardware class',
      })
    }
  }
  return { measure, nodeCapacity, nodeBenchmarkIncomplete, notes }
}

export async function setupBenchmark(
  ctx: McpContext,
  args: { readonly nodeId?: string },
): Promise<SetupBenchmarkResult | NoSessionResult | RefusedResult> {
  const [status, accelerators, capacity] = await Promise.all([
    supportBenchmarkStatus(ctx, args.nodeId !== undefined ? { nodeId: args.nodeId } : {}),
    readAccelerators(ctx),
    withHub(ctx, async (connection) =>
      readQuery(
        connection.client,
        'pipelineOrchestrator.getNodeCapacityVerdict',
        {},
        z.array(NodeCapacitySchema),
      ),
    ),
  ])
  const verdicts =
    'ok' in capacity && capacity.ok === true
      ? capacity.value.filter((c) => args.nodeId === undefined || c.nodeId === args.nodeId)
      : []
  if (status.status !== 'ok') return status
  if (accelerators.status !== 'ok') return accelerators
  const nodes =
    args.nodeId !== undefined
      ? accelerators.nodes.filter((n) => n.nodeId === args.nodeId)
      : accelerators.nodes
  return {
    status: 'ok',
    run: status.run,
    storedResults: status.storedResults,
    nodes,
    proposal: proposeBenchmarks(nodes, verdicts),
    unavailable: { ...status.unavailable, ...accelerators.unavailable },
  }
}
