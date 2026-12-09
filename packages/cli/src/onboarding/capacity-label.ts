/**
 * Two numbers for one measured capacity, always shown together: what Auto tune
 * PLANS to put on the node (it keeps headroom free) and the raw measured limit.
 * The planned figure is Auto tune's own function, never a second formula.
 */
import { DEFAULT_HEADROOM, NODE_BENCHMARK_DEFAULTS, capacitySessionsOf } from '@dominevo/types'

/** Cameras Auto tune plans on a node whose measured limit is `measured` cameras. */
export function plannedCameras(measured: number): number {
  const cameraFps = NODE_BENCHMARK_DEFAULTS.fpsPerStream
  return capacitySessionsOf(measured * cameraFps, DEFAULT_HEADROOM, cameraFps)
}

/** `planned 4 camera(s) (measured limit 8)`, from both numbers. */
export function capacityLabelOf(planned: number, measured: number): string {
  return `planned ${planned} camera(s) (measured limit ${measured})`
}

/** The label for one node's measured limit. */
export function capacityLabel(measured: number): string {
  return capacityLabelOf(plannedCameras(measured), measured)
}
