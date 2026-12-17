import type { LibraryStream, MediaPlayerAcceptedFormats } from '@dominevo/types'
import type { ProbeResult } from '../probe.js'

export type CastRefusal =
  | 'unknown-probe'
  | 'container'
  | 'video-codec'
  | 'audio-codec'
  | 'resolution'

export type CastDelivery =
  | {
      readonly kind: 'direct'
      readonly contentType: string
      readonly audioTrackIndex: number | null
    }
  | { readonly kind: 'refused'; readonly reason: CastRefusal }

const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
])

function refused(reason: CastRefusal): CastDelivery {
  return { kind: 'refused', reason }
}

function accepts(list: readonly string[], value: string): boolean {
  const wanted = value.toLowerCase()
  return list.some((item) => item.toLowerCase() === wanted)
}

/** The audio stream a receiver would play: its position among the audio streams, and the stream. */
function chosenAudio(
  audio: readonly LibraryStream[],
  audioTrackIndex: number | undefined,
): { readonly position: number; readonly stream: LibraryStream } | null {
  if (audio.length === 0) return null
  const position =
    audioTrackIndex ??
    Math.max(
      0,
      audio.findIndex((s) => s.isDefault),
    )
  const stream = audio[position]
  return stream === undefined ? null : { position, stream }
}

/**
 * Whether a receiver can play a probed file as it is. `audioTrackIndex` is the position among the
 * file's AUDIO streams (0 = the first audio stream), the same ordinal the `playMedia` input
 * carries — not the stream's absolute index in the container. Without it the default-flagged audio
 * stream is chosen, else the first. An index past the last audio stream is refused as
 * `audio-codec`: the stream cannot be checked, so it is not promised.
 * Order: probe, container, video codec, height, audio codec. An audio-only file skips the video
 * checks; an unknown height never refuses.
 */
export function decideCastDelivery(
  probe: ProbeResult | null,
  accepted: MediaPlayerAcceptedFormats,
  audioTrackIndex?: number,
): CastDelivery {
  if (probe === null) return refused('unknown-probe')
  const contentType = probe.container === null ? undefined : CONTENT_TYPES.get(probe.container)
  if (
    probe.container === null ||
    contentType === undefined ||
    !accepts(accepted.containers, probe.container)
  ) {
    return refused('container')
  }
  const video = probe.streams.find((s) => s.kind === 'video')
  if (video !== undefined) {
    if (!accepts(accepted.videoCodecs, video.codec)) return refused('video-codec')
    if (accepted.maxHeight !== null && video.height !== null && video.height > accepted.maxHeight) {
      return refused('resolution')
    }
  }
  const audio = probe.streams.filter((s) => s.kind === 'audio')
  if (audio.length === 0) return { kind: 'direct', contentType, audioTrackIndex: null }
  const chosen = chosenAudio(audio, audioTrackIndex)
  if (chosen === null || !accepts(accepted.audioCodecs, chosen.stream.codec))
    return refused('audio-codec')
  return { kind: 'direct', contentType, audioTrackIndex: chosen.position }
}
