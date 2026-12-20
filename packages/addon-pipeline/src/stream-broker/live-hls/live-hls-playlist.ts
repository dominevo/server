/**
 * The LL-HLS media playlist of one camera's ring (planning#1359). Pure: a snapshot in, text out.
 *
 * `EXT-X-VERSION:9` with `CAN-BLOCK-RELOAD`, `EXT-X-PART` for the newest segments, and an
 * `EXT-X-PRELOAD-HINT` for the part that comes next. URIs are relative (`part-<msn>.<n>.m4s`,
 * `seg-<msn>.m4s`, `init.mp4`): the token sits in the path the playlist was fetched from, and
 * `parseLiveHlsMediaPath` is the only reader of every name written here.
 */
import type { HlsSegment } from './live-hls-ring.js'

/** Segments whose parts are still listed. Older ones are listed as plain `EXTINF` segments. */
export const LIVE_HLS_PARTS_LISTED_SEGMENTS = 3

/** `PART-HOLD-BACK` is at least three part targets (spec). */
const PART_HOLD_BACK_FACTOR = 3

export interface LiveHlsPlaylistInput {
  readonly segments: readonly HlsSegment[]
  /** The configured part target; raised to the longest part actually written (the spec's rule). */
  readonly partTargetMs: number
  /** `LiveHlsRing.longestSegmentMs`: the longest complete segment ever held, eviction included. */
  readonly longestSegmentMs: number
}

function seconds(ms: number, digits = 3): string {
  return (ms / 1000).toFixed(digits)
}

/**
 * `null` until the first part exists: a client is told to wait (the plane answers 503), never
 * handed a playlist with nothing in it.
 */
export function buildLiveHlsPlaylist(input: LiveHlsPlaylistInput): string | null {
  const { segments } = input
  const first = segments[0]
  if (first === undefined) return null
  const last = segments[segments.length - 1]
  if (last === undefined || last.parts.length === 0) return null

  const longestPartMs = segments.reduce(
    (max, s) => s.parts.reduce((m, p) => Math.max(m, p.durationMs), max),
    0,
  )
  const partTargetMs = Math.max(input.partTargetMs, Math.ceil(longestPartMs))
  // TARGETDURATION is the integer ceiling of the longest COMPLETE segment, never less than one,
  // and it never shrinks for a stream (RFC 8216: a client may not see it change): the ring keeps
  // the longest it ever held, so evicting that segment does not lower it.
  const longestSegmentMs = segments
    .filter((s) => s.complete)
    .reduce((max, s) => Math.max(max, s.durationMs), input.longestSegmentMs)
  const targetDuration = Math.max(1, Math.ceil(longestSegmentMs / 1000))

  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:9',
    `#EXT-X-TARGETDURATION:${String(targetDuration)}`,
    `#EXT-X-PART-INF:PART-TARGET=${seconds(partTargetMs)}`,
    `#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=${seconds(
      partTargetMs * PART_HOLD_BACK_FACTOR,
    )}`,
    `#EXT-X-MEDIA-SEQUENCE:${String(first.msn)}`,
    '#EXT-X-INDEPENDENT-SEGMENTS',
    '#EXT-X-MAP:URI="init.mp4"',
  ]

  const partsFrom = Math.max(0, segments.length - LIVE_HLS_PARTS_LISTED_SEGMENTS)
  segments.forEach((segment, position) => {
    if (position >= partsFrom) {
      for (const part of segment.parts) {
        lines.push(
          `#EXT-X-PART:DURATION=${seconds(part.durationMs)},URI="part-${String(part.msn)}.${String(
            part.index,
          )}.m4s"${part.independent ? ',INDEPENDENT=YES' : ''}`,
        )
      }
    }
    if (segment.complete) {
      lines.push(`#EXTINF:${seconds(segment.durationMs)},`, `seg-${String(segment.msn)}.m4s`)
    }
  })

  // The hint names the next part of the OPEN segment. When that part turns out to open the next
  // segment instead, the ring reports the wait as `superseded` and the plane re-answers with the
  // playlist, which then names the real next part.
  if (!last.complete) {
    lines.push(
      `#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-${String(last.msn)}.${String(last.parts.length)}.m4s"`,
    )
  }
  return `${lines.join('\n')}\n`
}
