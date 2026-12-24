import type { WorkerDialTiming } from './worker-protocol.js'

/**
 * What the worker reported about its dial, as fields of the runner's
 * `session-decode: detection first frame` line. Nothing when no report came:
 * unknown is not `software` and not zero.
 */
export function dialTimingMeta(
  dial: WorkerDialTiming | null | undefined,
): Partial<WorkerDialTiming> {
  if (!dial) return {}
  return {
    hwContextMs: dial.hwContextMs,
    demuxerOpenMs: dial.demuxerOpenMs,
    decoderCreateMs: dial.decoderCreateMs,
    firstDecodeMs: dial.firstDecodeMs,
    streamInfoProbed: dial.streamInfoProbed,
    ...(dial.decodeBackend !== undefined ? { decodeBackend: dial.decodeBackend } : {}),
    ...(dial.scalePath !== undefined ? { scalePath: dial.scalePath } : {}),
  }
}
