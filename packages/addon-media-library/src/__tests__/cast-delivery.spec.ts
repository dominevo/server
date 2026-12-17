import type { LibraryStream, MediaPlayerAcceptedFormats } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { decideCastDelivery } from '../cast/cast-delivery.js'
import type { ProbeResult } from '../probe.js'

const PLAIN: MediaPlayerAcceptedFormats = {
  containers: ['mp4', 'webm'],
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

  it('webm maps to video/webm', () => {
    expect(decideCastDelivery(probe('webm', 'h264', 720, 'opus'), PLAIN)).toMatchObject({
      kind: 'direct',
      contentType: 'video/webm',
    })
  })

  it('mkv to a plain receiver is refused on the container', () => {
    expect(decideCastDelivery(probe('mkv', 'h264', 1080, 'aac'), PLAIN)).toEqual({
      kind: 'refused',
      reason: 'container',
    })
  })

  it('a container the receiver does not list is refused even when it has a content type', () => {
    const mp4Only: MediaPlayerAcceptedFormats = { ...PLAIN, containers: ['mp4'] }
    expect(decideCastDelivery(probe('webm', 'h264', 720, 'opus'), mp4Only)).toEqual({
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

  it('choosing the aac track (index among audio streams) plays direct', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'eac3', 'aac'), PLAIN, 1)).toEqual({
      kind: 'direct',
      contentType: 'video/mp4',
      audioTrackIndex: 1,
    })
  })

  it('an audioTrackIndex past the last audio stream is refused on the audio codec', () => {
    expect(decideCastDelivery(probe('mp4', 'h264', 1080, 'aac'), PLAIN, 3)).toEqual({
      kind: 'refused',
      reason: 'audio-codec',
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
