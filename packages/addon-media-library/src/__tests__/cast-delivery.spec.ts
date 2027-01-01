import type { LibraryStream, MediaPlayerAcceptedFormats } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { decideCastDelivery } from '../cast/cast-delivery.js'
import type { ProbeResult } from '../probe.js'

const PLAIN: MediaPlayerAcceptedFormats = {
  containers: ['mp4'],
  videoCodecs: ['h264'],
  audioCodecs: ['aac', 'mp3', 'opus'],
  subtitleFormats: ['webvtt'],
  maxHeight: 1080,
  hdr: false,
}
const GOOGLE_TV: MediaPlayerAcceptedFormats = {
  ...PLAIN,
  videoCodecs: ['h264', 'hevc'],
  audioCodecs: ['aac', 'mp3', 'opus', 'ac3', 'eac3'],
  maxHeight: 2160,
  hdr: true,
}

function stream(
  index: number,
  kind: LibraryStream['kind'],
  codec: string,
  extra: Partial<LibraryStream> = {},
): LibraryStream {
  return {
    index,
    kind,
    codec,
    profile: null,
    language: null,
    channels: null,
    bitDepth: null,
    hdr: null,
    width: null,
    height: null,
    isDefault: false,
    isForced: false,
    title: null,
    isHearingImpaired: false,
    ...extra,
  }
}

function probe(
  container: string | null,
  video: string,
  height: number | null,
  ...audio: string[]
): ProbeResult {
  return {
    container,
    durationMs: 1000,
    chapters: [],
    streams: [
      stream(0, 'video', video, { height }),
      ...audio.map((codec, i) => stream(i + 1, 'audio', codec, { isDefault: i === 0 })),
    ],
  }
}

describe('decideCastDelivery', () => {
  it('mp4 h264 aac to a plain receiver plays direct', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'aac'), PLAIN)).toEqual({
      kind: 'direct',
      contentType: 'video/mp4',
      audioTrackIndex: 0,
    })
  })

  it('webm is refused on the container until a remux exists', () => {
    const lists: MediaPlayerAcceptedFormats = { ...PLAIN, containers: ['mp4', 'webm'] }
    expect(decideCastDelivery(probe('webm', 'h264', 720, 'opus'), lists)).toEqual({
      kind: 'refused',
      reason: 'container',
    })
  })

  it('mkv to a plain receiver is refused on the container', () => {
    expect(decideCastDelivery(probe('mkv', 'h264', 1080, 'aac'), PLAIN)).toEqual({
      kind: 'refused',
      reason: 'container',
    })
  })

  it('a container the receiver does not list is refused even when it has a content type', () => {
    const none: MediaPlayerAcceptedFormats = { ...PLAIN, containers: [] }
    expect(decideCastDelivery(probe('mp4', 'h264', 720, 'aac'), none)).toEqual({
      kind: 'refused',
      reason: 'container',
    })
  })

  it('a null container is a container refusal, not unknown-probe', () => {
    expect(decideCastDelivery(probe(null, 'h264', 1080, 'aac'), PLAIN)).toEqual({
      kind: 'refused',
      reason: 'container',
    })
  })

  it('hevc to a plain receiver is refused on the video codec', () => {
    expect(decideCastDelivery(probe('mp4', 'hevc', 1080, 'aac'), PLAIN)).toEqual({
      kind: 'refused',
      reason: 'video-codec',
    })
  })

  it('hevc to Google TV plays direct, case-insensitively', () => {
    expect(decideCastDelivery(probe('mp4', 'HEVC', 1080, 'AAC'), GOOGLE_TV)).toMatchObject({
      kind: 'direct',
    })
  })

  it('2160p h264 to a plain receiver is refused on resolution', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 2160, 'aac'), PLAIN)).toEqual({
      kind: 'refused',
      reason: 'resolution',
    })
  })

  it('an unknown height is not refused on resolution', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', null, 'aac'), PLAIN)).toMatchObject({
      kind: 'direct',
    })
  })

  it('an eac3 default track to a plain receiver is refused on the audio codec', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'eac3', 'aac'), PLAIN)).toEqual({
      kind: 'refused',
      reason: 'audio-codec',
    })
  })

  it('asking for the aac track behind an ac3 default is refused: the receiver plays the default', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'ac3', 'aac'), GOOGLE_TV, 1)).toEqual({
      kind: 'refused',
      reason: 'audio-track',
    })
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'ac3', 'aac'), PLAIN, 1)).toEqual({
      kind: 'refused',
      reason: 'audio-track',
    })
  })

  it('asking for the default track itself plays direct', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'aac', 'ac3'), PLAIN, 0)).toEqual({
      kind: 'direct',
      contentType: 'video/mp4',
      audioTrackIndex: 0,
    })
  })

  it('with no index, a default aac plays direct', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'aac', 'ac3'), PLAIN)).toEqual({
      kind: 'direct',
      contentType: 'video/mp4',
      audioTrackIndex: 0,
    })
  })

  it('an audioTrackIndex past the last audio stream is refused as an audio-track', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'aac'), PLAIN, 3)).toEqual({
      kind: 'refused',
      reason: 'audio-track',
    })
  })

  it('an HDR stream on a receiver that takes the codec but not HDR is refused as video-codec', () => {
    const hdr: ProbeResult = {
      container: 'mp4',
      durationMs: 1,
      chapters: [],
      streams: [
        stream(0, 'video', 'hevc', { height: 2160, hdr: 'hdr10' }),
        stream(1, 'audio', 'aac', { isDefault: true }),
      ],
    }
    const hevcNoHdr: MediaPlayerAcceptedFormats = { ...GOOGLE_TV, hdr: false }
    expect(decideCastDelivery(hdr, hevcNoHdr)).toEqual({ kind: 'refused', reason: 'video-codec' })
    expect(decideCastDelivery(hdr, GOOGLE_TV)).toMatchObject({ kind: 'direct' })
  })

  it('an unknown hdr (null) is not refused on a receiver without HDR', () => {
    expect(
      decideCastDelivery(probe('mp4', 'hevc', 1080, 'aac'), { ...GOOGLE_TV, hdr: false }),
    ).toMatchObject({
      kind: 'direct',
    })
  })

  it('with no default flag the first audio stream is the default', () => {
    const noDefault: ProbeResult = {
      container: 'mp4',
      durationMs: 1,
      chapters: [],
      streams: [
        stream(0, 'video', 'h264', { height: 720 }),
        stream(1, 'audio', 'eac3'),
        stream(2, 'audio', 'aac'),
      ],
    }
    expect(decideCastDelivery(noDefault, PLAIN)).toEqual({ kind: 'refused', reason: 'audio-codec' })
  })

  it('an audio-only file skips the video checks', () => {
    const audioOnly: ProbeResult = {
      container: 'mp4',
      durationMs: 1,
      chapters: [],
      streams: [stream(0, 'audio', 'aac')],
    }
    expect(decideCastDelivery(audioOnly, PLAIN)).toEqual({
      kind: 'direct',
      contentType: 'video/mp4',
      audioTrackIndex: 0,
    })
  })

  it('a file with no audio stream plays direct with a null track', () => {
    const silent: ProbeResult = {
      container: 'mp4',
      durationMs: 1,
      chapters: [],
      streams: [stream(0, 'video', 'h264', { height: 720 })],
    }
    expect(decideCastDelivery(silent, PLAIN)).toEqual({
      kind: 'direct',
      contentType: 'video/mp4',
      audioTrackIndex: null,
    })
  })

  it('a missing probe is unknown-probe', () => {
    expect(decideCastDelivery(null, PLAIN)).toEqual({ kind: 'refused', reason: 'unknown-probe' })
  })
})
