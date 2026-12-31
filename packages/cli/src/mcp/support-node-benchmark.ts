/**
 * `support_node_benchmark_start`: starts the hub's NODE benchmark (the capacity
 * ramp that fills the node's decode and detection verdict, and the cells Auto
 * tune reads). Two steps like every gated tool: the preview is the hub's own
 * preflight (what it loads, how long, which live cameras move off the node),
 * and issues a one-shot token bound to the arguments; the confirm calls
 * `startNodeBenchmark`. Progress is read with `support_benchmark_status`.
 */
import {
  NODE_BENCHMARK_DEFAULTS,
  NodeBenchmarkCandidatesSchema,
  NodeBenchmarkPreflightSchema,
  type NodeBenchmarkPlanInput,
  type NodeBenchmarkPreflight,
} from '@dominevo/types'
import {
  confirmationCaller,
  runGated,
  type DryRunOutcome,
  type GatedResult,
  type GatedToolSpec,
  type HubClient,
} from '@dominevo/develop'
import { z } from 'zod'
import type { McpContext } from './context.js'
import { noSessionResult, readQuery } from './ops-hub.js'
import type { NoSessionResult } from './ops-hub.js'

export const NODE_BENCHMARK_START_TOOL = 'support_node_benchmark_start'

export interface NodeBenchmarkStartArgs {
  readonly nodeId: string
  /** One device only; default: every enabled, available device of the node. */
  readonly deviceKey?: string
}

const StartAnswerSchema = z.union([
  z.looseObject({ kind: z.literal('started'), runId: z.string() }),
  z.looseObject({
    kind: z.literal('refused'),
    preflight: NodeBenchmarkPreflightSchema,
  }),
])

export interface NodeBenchmarkStartResult {
  readonly started: boolean
  readonly runId: string | null
  readonly refusals: readonly string[]
  readonly next: string
}

async function planOf(
  client: HubClient,
  args: NodeBenchmarkStartArgs,
): Promise<
  | { readonly ok: true; readonly plan: NodeBenchmarkPlanInput }
  | { readonly ok: false; readonly problem: string }
> {
  const candidates = await readQuery(
    client,
    'pipelineOrchestrator.getNodeBenchmarkCandidates',
    { nodeId: args.nodeId },
    NodeBenchmarkCandidatesSchema,
  )
  if (!candidates.ok) return { ok: false, problem: candidates.reason }
  if (!candidates.value.reachable) {
    return { ok: false, problem: `${args.nodeId} is not reachable: its devices cannot be listed` }
  }
  const devices = candidates.value.devices
    .filter((d) => d.available && d.enabled && d.suggested.length > 0)
    .filter((d) => args.deviceKey === undefined || d.deviceKey === args.deviceKey)
    .map((d) => ({
      deviceKey: d.deviceKey,
      modelIds: d.suggested.slice(0, NODE_BENCHMARK_DEFAULTS.maxModelsPerDevice),
    }))
  if (devices.length === 0) {
    return {
      ok: false,
      problem:
        args.deviceKey === undefined
          ? `${args.nodeId} has no enabled, available inference device to measure`
          : `${args.deviceKey} is not an enabled, available device of ${args.nodeId} (ops_accelerators lists them)`,
    }
  }
  return { ok: true, plan: { nodeId: args.nodeId, devices } }
}

function describePreflight(p: NodeBenchmarkPreflight): { readonly [key: string]: unknown } {
  return {
    action: 'start the node benchmark (decode, detection and pipeline capacity ramp)',
    nodeId: p.nodeId,
    devices: p.devices.map((d) => ({ deviceKey: d.deviceKey, models: d.modelIds })),
    phases: p.phases,
    estimatedMinutes: Math.round(p.estimatedDurationMs / 60_000),
    budgetMinutes: Math.round(p.budgetMs / 60_000),
    camerasLeavingTheNode: p.moving.map((c) => c.deviceId),
    camerasStayingOnTheNode: p.staying.map((c) => c.deviceId),
    impact: [
      'The node is put in benchmark mode: live cameras detected on it are moved off it for the run, and any that stay (or share the machine) run slower and flag the result as contaminated.',
      `It ends by itself within ${Math.round(p.budgetMs / 60_000)} minutes at the latest and the cluster is restored.`,
      'Results are stored and are what Auto tune and the capacity verdict read. Read progress with support_benchmark_status.',
    ],
  }
}

export async function nodeBenchmarkDryRun(
  client: HubClient,
  args: NodeBenchmarkStartArgs,
): Promise<DryRunOutcome> {
  const refuse = (problem: string): DryRunOutcome => ({ confirmable: false, describe: { problem } })
  const plan = await planOf(client, args)
  if (!plan.ok) return refuse(plan.problem)
  const preflight = await readQuery(
    client,
    'pipelineOrchestrator.getNodeBenchmarkPreflight',
    plan.plan,
    NodeBenchmarkPreflightSchema,
  )
  if (!preflight.ok) return refuse(preflight.reason)
  if (!preflight.value.canStart) {
    return refuse(
      `the hub will not start it: ${preflight.value.refusals.map((r) => r.detail).join('; ')}`,
    )
  }
  return { confirmable: true, describe: describePreflight(preflight.value) }
}

export async function nodeBenchmarkExecute(
  client: HubClient,
  args: NodeBenchmarkStartArgs,
): Promise<NodeBenchmarkStartResult> {
  const plan = await planOf(client, args)
  if (!plan.ok) throw new Error(plan.problem)
  const raw = await client.call('POST', 'pipelineOrchestrator.startNodeBenchmark', plan.plan)
  const answer = StartAnswerSchema.safeParse(raw)
  if (!answer.success) throw new Error('startNodeBenchmark answered something unexpected')
  if (answer.data.kind === 'refused') {
    return {
      started: false,
      runId: null,
      refusals: answer.data.preflight.refusals.map((r) => r.detail),
      next: 'Fix what the refusals name, then preview again.',
    }
  }
  return {
    started: true,
    runId: answer.data.runId,
    refusals: [],
    next: 'Read progress with support_benchmark_status; the verdict appears in setup_wizard when it ends.',
  }
}

export function nodeBenchmarkStartSpec(client: HubClient): GatedToolSpec<NodeBenchmarkStartArgs> {
  return {
    tool: NODE_BENCHMARK_START_TOOL,
    dryRun: (args) => nodeBenchmarkDryRun(client, args),
    execute: (args) => nodeBenchmarkExecute(client, args),
  }
}

export async function supportNodeBenchmarkStart(
  ctx: McpContext,
  args: NodeBenchmarkStartArgs,
  confirmToken: string | undefined,
): Promise<GatedResult | NoSessionResult> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  if (outcome.connection.tier !== 'admin') {
    return {
      status: 'refused',
      reason: outcome.connection.adminHint ?? 'this credential is not admin-scoped',
    }
  }
  const spec = nodeBenchmarkStartSpec(outcome.connection.client)
  return runGated(ctx.gate, spec, args, confirmToken, confirmationCaller(outcome.connection))
}
