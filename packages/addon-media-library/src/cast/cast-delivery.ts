import type { CastRefusal, LibraryStream, MediaPlayerAcceptedFormats } from '@dominevo/types'
import type { ProbeResult } from '../probe.js'

export type { CastRefusal }

export type CastDelivery =
  | {
      readonly kind: 'direct'
      readonly contentType: string
      readonly audioTrackIndex: number | null
    }
  | { readonly kind: 'refused'; readonly reason: CastRefusal }

const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['mp4', 'video/mp4'],
])

function refused(reason: CastRefusal): CastDelivery {
  return { kind: 'refused', reason }
}

function accepts(list: readonly string[], value: string): boolean {
  const wanted = value.toLowerCase()
  return list.some((item) => item.toLowerCase() === wanted)
}

/** The audio stream a receiver plays, with its position among the audio streams: the default-flagged one, else the first. */
function playedAudio(
  audio: readonly LibraryStream[],
): { readonly position: number; readonly stream: LibraryStream } | null {
  const position = Math.max(
    0,
    audio.findIndex((s) => s.isDefault),
  )
  const stream = audio[position]
  return stream === undefined ? null : { position, stream }
}

/**
 * Whether a receiver can play a probed file as it is. Track selection does not exist yet: the
 * receiver plays the default-flagged audio stream, else the first, and that is the stream checked.
 * `audioTrackIndex` (the position among the file's AUDIO streams, 0 = the first) is accepted only
 * when it names that stream; any other is refused `audio-track`.
 * Order: probe, container, video codec (an HDR stream needs an HDR receiver; an unknown HDR is not
 * refused), height, audio track, audio codec. An audio-only file skips the video checks; an
 * unknown height never refuses.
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
    if (video.hdr !== null && !accepted.hdr) return refused('video-codec')
    if (accepted.maxHeight !== null && video.height !== null && video.height > accepted.maxHeight) {
      return refused('resolution')
    }
  }
  const audio = probe.streams.filter((s) => s.kind === 'audio')
  if (audio.length === 0) return { kind: 'direct', contentType, audioTrackIndex: null }
  const chosen = playedAudio(audio)
  if (chosen === null) return refused('audio-codec')
  if (audioTrackIndex !== undefined && audioTrackIndex !== chosen.position)
    return refused('audio-track')
  if (!accepts(accepted.audioCodecs, chosen.stream.codec)) return refused('audio-codec')
  return { kind: 'direct', contentType, audioTrackIndex: chosen.position }
}
