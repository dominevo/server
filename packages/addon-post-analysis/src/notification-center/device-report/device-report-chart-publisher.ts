import type { NcArtifactPublishMeta } from '../artifact-index.js'
import type { NcArtifactPublication } from '../hub-artifact-plane.js'

export type DeviceReportChartPublisher = (
  bytes: Uint8Array,
  mime: string,
  meta: NcArtifactPublishMeta,
) => Promise<NcArtifactPublication>

export interface IndexedArtifactPublisher {
  publishIndexed: DeviceReportChartPublisher
}

/**
 * The producer's `publishChart`, or undefined when this node has no artifact plane NOW. The plane is
 * served after the centre is built, so the producer asks each time it runs, never once at boot:
 * the producer then logs "no artifact plane on this node", the true cause, instead of
 * a "the hub store did not take it" a stand-in `{ artifactId: null }` would claim.
 */
export function deviceReportChartPublisher(
  plane: IndexedArtifactPublisher | null | undefined,
): DeviceReportChartPublisher | undefined {
  if (plane === undefined || plane === null) return undefined
  return (bytes, mime, meta) => plane.publishIndexed(bytes, mime, meta)
}
