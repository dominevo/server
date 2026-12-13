/**
 * device-stats-model — the figures of a camera as the tiles print them, pure: which node its metrics
 * are asked of, a bitrate with its unit, when a packet loss is a warning, and the short history a
 * sparkline draws. A figure the hub did not send stays `null`: a tile draws the dash, never a zero.
 */
import type { PipelineAssignment } from './detail-schemas.js'

/** An addon-scoped runner id is not a node the metrics can be routed to. */
const ADDON_RUNNER_PREFIX = 'addon:'
const KBPS_PER_MBPS = 1_000
/** Above this packet loss (percent) the web page marks the stream. */
export const PACKET_LOSS_WARNING_PERCENT = 1
/** How many readings a sparkline keeps. */
export const SPARKLINE_SAMPLES = 30

/** The node the camera's pipeline runs on; `null` asks the hub to route the read itself. */
export function routingNodeId(assignment: PipelineAssignment | null): string | null {
  const nodeId = assignment?.agentNodeId ?? null
  if (nodeId === null || nodeId === '' || nodeId.startsWith(ADDON_RUNNER_PREFIX)) return null
  return nodeId
}

export interface MetricsInput {
  readonly deviceId: number
  readonly nodeId?: string
}
export function metricsInput(deviceId: number, nodeId: string | null): MetricsInput {
  return nodeId === null ? { deviceId } : { deviceId, nodeId }
}

export interface BitrateQuantity {
  readonly value: number
  readonly unit: 'kbps' | 'Mbps'
}

/** `850` as 850 kbps, `2400` as 2.4 Mbps; `null` stays `null`. */
export function bitrateQuantity(kbps: number | null): BitrateQuantity | null {
  if (kbps === null || !Number.isFinite(kbps) || kbps < 0) return null
  if (kbps < KBPS_PER_MBPS) return { value: Math.round(kbps), unit: 'kbps' }
  return { value: Math.round((kbps / KBPS_PER_MBPS) * 10) / 10, unit: 'Mbps' }
}

export function packetLossIsWarning(percent: number | null): boolean {
  return percent !== null && percent > PACKET_LOSS_WARNING_PERCENT
}

export type SampleHistory = Readonly<Record<string, readonly (number | null)[]>>
export interface StreamSample {
  readonly streamId: string
  readonly observedBitrateKbps: number | null
}

/** Each stream's history with this reading appended, oldest first, bounded; a gone stream is dropped. */
export function appendSamples(
  history: SampleHistory,
  streams: readonly StreamSample[],
): SampleHistory {
  const out: Record<string, readonly (number | null)[]> = {}
  for (const stream of streams) {
    const next = [...(history[stream.streamId] ?? []), stream.observedBitrateKbps]
    out[stream.streamId] = next.slice(-SPARKLINE_SAMPLES)
  }
  return out
}
