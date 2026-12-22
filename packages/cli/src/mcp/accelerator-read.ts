/**
 * The hub's accelerator report (`pipelineOrchestrator.getAcceleratorReport`, the `ops_accelerators`
 * tool) for the setup tools that build on it. The rules (hardware class, devices, the
 * DETECTOR_PERF row) live on the hub; this only reads the answer.
 */
import { AcceleratorReportSchema, type NodeAccelerators } from '@dominevo/types'
import { readQuery, withHub, type NoSessionResult, type RefusedResult } from './ops-hub.js'

export interface AcceleratorRead {
  readonly status: 'ok'
  readonly nodes: readonly NodeAccelerators[]
  readonly nodesTruncated: number
  readonly unavailable: { readonly [part: string]: string }
}

export async function readAccelerators(
  ctx: Parameters<typeof withHub>[0],
): Promise<AcceleratorRead | NoSessionResult | RefusedResult> {
  return withHub(ctx, async (connection): Promise<AcceleratorRead | RefusedResult> => {
    if (connection.tier !== 'admin') {
      return {
        status: 'refused',
        reason: `the accelerator report is admin-tier and this credential is not admin-scoped.${connection.adminHint ? ` ${connection.adminHint}` : ''}`,
      }
    }
    const read = await readQuery(
      connection.client,
      'pipelineOrchestrator.getAcceleratorReport',
      {},
      AcceleratorReportSchema,
    )
    if (!read.ok) {
      return { status: 'ok', nodes: [], nodesTruncated: 0, unavailable: { nodes: read.reason } }
    }
    return {
      status: 'ok',
      nodes: read.value.nodes ?? [],
      nodesTruncated: read.value.nodesTruncated,
      unavailable: read.value.unavailable,
    }
  })
}
