/**
 * `getAcceleratorReport` (the `ops_accelerators` tool): per node, the inference devices it has,
 * the Auto-tune hardware class the node maps to, and whether the measured latency table
 * (`DETECTOR_PERF`) holds a row for that class and accelerator. A node whose hardware or devices
 * could not be read is unknown with a fixed reason code, never "no accelerator" (D315, D393).
 */
import { z } from 'zod'
import { DETECTOR_PERF } from '../pipeline/auto-tune/detector-performance.js'
import {
  AcceleratorKindSchema,
  HardwareClassIdSchema,
  type AcceleratorKind,
  type HardwareClassId,
} from '../pipeline/auto-tune/plan-schemas.js'
import { ReadFailureCodeSchema } from './read-failure.js'

export const ACCELERATOR_REPORT_NODE_LIMIT = 30

export const BenchmarkRowSchema = z.discriminatedUnion('state', [
  /** At least one measured cell exists for this class and accelerator. */
  z.object({
    state: z.literal('measured'),
    measuredCells: z.number().int(),
    estimatedCells: z.number().int(),
  }),
  /** Cells exist but every one is scaled from another class (D930). */
  z.object({ state: z.literal('estimated-only'), estimatedCells: z.number().int() }),
  z.object({ state: z.literal('none') }),
])
export type BenchmarkRow = z.infer<typeof BenchmarkRowSchema>

/** Pure: does DETECTOR_PERF hold a row for this class and accelerator? */
export function benchmarkRowFor(
  hardwareClass: HardwareClassId,
  kind: AcceleratorKind | null,
): BenchmarkRow | null {
  if (kind === null) return null
  const column = DETECTOR_PERF[hardwareClass]?.[kind]
  if (column === undefined) return { state: 'none' }
  const cells = Object.values(column)
  const measured = cells.filter((c) => c.measured).length
  const estimated = cells.length - measured
  if (measured > 0) return { state: 'measured', measuredCells: measured, estimatedCells: estimated }
  if (estimated > 0) return { state: 'estimated-only', estimatedCells: estimated }
  return { state: 'none' }
}

export const AcceleratorDeviceSchema = z.object({
  key: z.string(),
  backend: z.string(),
  device: z.string(),
  available: z.boolean(),
  presence: z.string().nullable(),
  enabled: z.boolean(),
  /** `null` = a camera-root candidate; otherwise why the dispatcher drops it. */
  exclusion: z.string().nullable(),
  defaultModelId: z.string(),
  acceleratorKind: AcceleratorKindSchema.nullable(),
  benchmark: BenchmarkRowSchema.nullable(),
})
export type AcceleratorDevice = z.infer<typeof AcceleratorDeviceSchema>

export const NodeAcceleratorsSchema = z.object({
  nodeId: z.string(),
  online: z.boolean(),
  /** `null`: the node's hardware could not be read (reason in `unavailable`). */
  hardwareClass: HardwareClassIdSchema.nullable(),
  cpuModel: z.string().nullable(),
  /** `null`: the node's devices could not be read: unknown, not "none". */
  devices: z.array(AcceleratorDeviceSchema).nullable(),
  /** Part (`node`, `hardware`, `devices`) to why it is unknown: `offline` or a fixed read code. */
  unavailable: z.record(z.string(), z.union([z.literal('offline'), ReadFailureCodeSchema])),
})
export type NodeAccelerators = z.infer<typeof NodeAcceleratorsSchema>

export const AcceleratorReportSchema = z.object({
  /** `null` when the node list could not be read (reason in `unavailable.nodes`). */
  nodes: z.array(NodeAcceleratorsSchema).nullable(),
  nodesTruncated: z.number().int().nonnegative(),
  unavailable: z.record(z.string(), ReadFailureCodeSchema),
})
export type AcceleratorReport = z.infer<typeof AcceleratorReportSchema>
