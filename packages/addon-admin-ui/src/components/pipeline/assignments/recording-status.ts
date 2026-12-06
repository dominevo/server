/**
 * The recording column of the camera tables, as a pure function over the
 * `recording` block of `pipelineOrchestrator.getCameraStatuses`.
 *
 * `null` (or an absent block) means no recording cap is active for the camera
 * or the status was not composed: UNKNOWN, drawn "—", never "not recording"
 * and never 0 bytes (D393).
 */
import type { RecordingStorageMode } from '@dominevo/types'

export interface RecordingFacts {
  readonly mode: RecordingStorageMode
  readonly active: boolean
  readonly storageBytes: number
}

export type RecordingView =
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'active' | 'inactive'
      readonly mode: RecordingStorageMode
      /** Null when the byte count is not a usable number. */
      readonly storageBytes: number | null
    }

export function recordingView(recording: RecordingFacts | null | undefined): RecordingView {
  if (recording === null || recording === undefined) return { kind: 'unknown' }
  const bytes = Number.isFinite(recording.storageBytes) ? recording.storageBytes : null
  return {
    kind: recording.active ? 'active' : 'inactive',
    mode: recording.mode,
    storageBytes: bytes,
  }
}
