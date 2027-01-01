import type { LibraryStream, MediaStreamPlayer } from '@dominevo/types'
import { MEDIA_STREAM_PLAYERS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { FORMAT_NAMES } from '../rn-app/media-playability.js'
import { decideStream, type StreamRequest } from '../stream-decision.js'

const stream = (
  index: number,
  kind: LibraryStream['kind'],
  codec: string,
  more: Partial<LibraryStream> = {},
): LibraryStream => ({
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
  ...more,
})

const film = (
  container: string,
  video: string,
  audio: string,
  more: Partial<LibraryStream> = {},
): StreamRequest['file'] => ({
  container,
  probed: true,
  streams: [stream(0, 'video', video, more), stream(1, 'audio', audio)],
})

const ask = (
  player: MediaStreamPlayer,
  file: StreamRequest['file'],
  more: Partial<StreamRequest> = {},
): string => {
  const decision = decideStream({ player, file, quality: 'automatic', ...more })
  if (decision.rung === 'original') return 'original'
  if (decision.rung === 'refused') return `refused ${decision.reason} (${String(decision.cause)})`
  const sound = decision.audio === null ? 'none' : decision.audio.convert ? 'converted' : 'copied'
  return `copy (${decision.cause}), sound ${sound}`
}

const NEEDS_PICTURE = (cause: string): string => `refused picture-conversion-needed (${cause})`

describe('the ladder, per container, picture and sound', () => {
  // [container, picture, sound] -> iPhone, Android, browser; first try, nothing asked for.
  it.each([
    ['mp4', 'h264', 'aac', 'original', 'original', 'original'],
    ['mp4', 'hevc', 'ac3', 'original', 'original', 'original'],
    ['mkv', 'h264', 'aac', 'copy (container), sound copied', 'original', 'original'],
    ['mkv', 'h264', 'ac3', 'copy (container), sound copied', 'original', 'original'],
    ['mkv', 'h264', 'eac3', 'copy (container), sound copied', 'original', 'original'],
    ['mkv', 'h264', 'mp3', 'copy (container), sound converted', 'original', 'original'],
    ['mkv', 'h264', 'opus', 'copy (container), sound converted', 'original', 'original'],
    [
      ...['mkv', 'hevc', 'dts', 'copy (container), sound converted', 'original'],
      'copy (audio-codec), sound converted',
    ],
    [
      ...['mkv', 'hevc', 'truehd', 'copy (container), sound converted'],
      ...['copy (audio-codec), sound converted', 'copy (audio-codec), sound converted'],
    ],
    [
      ...['mp4', 'h264', 'dts', 'copy (audio-codec), sound converted', 'original'],
      'copy (audio-codec), sound converted',
    ],
    [
      ...['avi', 'h264', 'mp3', 'copy (container), sound converted', 'original'],
      'copy (container), sound converted',
    ],
    ['mkv', 'vp9', 'opus', NEEDS_PICTURE('video-codec'), 'original', 'original'],
    [
      ...['mkv', 'vc1', 'ac3', NEEDS_PICTURE('video-codec')],
      ...[NEEDS_PICTURE('video-codec'), NEEDS_PICTURE('video-codec')],
    ],
    ['avi', 'mpeg4', 'mp3', NEEDS_PICTURE('video-codec'), 'original', NEEDS_PICTURE('video-codec')],
  ])('%s %s %s', (container, video, audio, ios, android, web) => {
    const file = film(container, video, audio)
    expect([ask('ios', file), ask('android', file), ask('web', file)]).toEqual([ios, android, web])
  })

  // The player was given the film and gave up: the next rung down, once.
  it.each([
    [
      ...['mkv', 'h264', 'aac', 'copy (player-failed), sound copied'],
      'copy (player-failed), sound copied',
    ],
    [
      ...['mkv', 'hevc', 'ac3', 'copy (player-failed), sound converted'],
      'copy (player-failed), sound converted',
    ],
    ['mkv', 'av1', 'opus', NEEDS_PICTURE('video-codec'), NEEDS_PICTURE('video-codec')],
    ['mpeg', 'mpeg2video', 'mp2', NEEDS_PICTURE('video-codec'), NEEDS_PICTURE('video-codec')],
  ])('after a failure of the original: %s %s %s', (...row) => {
    const [container = '', video = '', audio = '', android, web] = row
    const file = film(container, video, audio)
    const failed = { failed: 'original' as const }
    expect([ask('android', file, failed), ask('web', file, failed)]).toEqual([android, web])
  })

  it('every format of the tables gets an answer on every player, and a sound never costs a picture', () => {
    for (const player of MEDIA_STREAM_PLAYERS)
      for (const container of FORMAT_NAMES.containers)
        for (const video of FORMAT_NAMES.video)
          for (const failed of [undefined, 'original'] as const) {
            const answers = FORMAT_NAMES.audio.map((audio) =>
              ask(player, film(container, video, audio), failed === undefined ? {} : { failed }),
            )
            // Whether the picture must be converted is the same whatever the sound is.
            const refused = answers.filter((a) => a.startsWith('refused'))
            const best = answers.find((a) => !a.startsWith('refused'))
            if (best?.startsWith('copy') === true) expect(refused).toEqual([])
          }
  })
})

describe('what a copy must not do', () => {
  it('a second failure is the end: a rung is not climbed back', () => {
    const file = film('mkv', 'h264', 'aac')
    expect(ask('web', file, { failed: 'stream' })).toBe(NEEDS_PICTURE('player-failed'))
  })

  it.each(['720p', '480p', '360p'] as const)('%s needs a new picture, and says so', (quality) => {
    expect(ask('ios', film('mkv', 'h264', 'aac'), { quality })).toBe(NEEDS_PICTURE('quality'))
  })

  it('original quality is the untouched picture, in another container if it must be', () => {
    const quality = 'original' as const
    expect(ask('ios', film('mp4', 'h264', 'aac'), { quality })).toBe('original')
    expect(ask('ios', film('mkv', 'h264', 'aac'), { quality })).toMatch(/^copy/)
  })

  it('a 10-bit H.264 picture is not copied for players without a decoder for it', () => {
    const file = film('mkv', 'h264', 'aac', { bitDepth: 10 })
    expect(ask('ios', file)).toBe(NEEDS_PICTURE('video-codec'))
    expect(ask('web', file, { failed: 'original' })).toBe(NEEDS_PICTURE('video-codec'))
    expect(ask('ios', film('mkv', 'hevc', 'aac', { bitDepth: 10 }))).toMatch(/^copy/)
    expect(ask('ios', film('mkv', 'hevc', 'aac', { bitDepth: 12 }))).toBe(
      NEEDS_PICTURE('video-codec'),
    )
  })

  it('Dolby Vision is copied only where the original of that picture plays', () => {
    const file = film('mkv', 'hevc', 'eac3', { hdr: 'dolby-vision' })
    expect(ask('ios', file)).toMatch(/^copy/)
    for (const player of ['android', 'web'] as const)
      expect(ask(player, file, { failed: 'original' })).toBe(NEEDS_PICTURE('dynamic-range'))
    const hdr10 = film('mkv', 'hevc', 'eac3', { hdr: 'hdr10' })
    expect(ask('android', hdr10, { failed: 'original' })).toMatch(/^copy/)
  })
})

describe('a file that was not probed', () => {
  const unknown = { container: null, probed: false, streams: [] }
  it('is tried as it is, and refused by name when that fails', () => {
    expect(ask('ios', unknown)).toBe('original')
    expect(ask('ios', unknown, { failed: 'original' })).toBe('refused not-probed (player-failed)')
  })
})

describe('the sound track', () => {
  const file: StreamRequest['file'] = {
    container: 'mp4',
    probed: true,
    streams: [
      stream(0, 'video', 'mjpeg'),
      stream(1, 'audio', 'dts'),
      stream(2, 'video', 'h264'),
      stream(3, 'audio', 'aac', { isDefault: true }),
      stream(4, 'subtitle', 'subrip'),
    ],
  }
  it('without a choice the original is fine as long as one track plays', () => {
    expect(ask('ios', file)).toBe('original')
  })
  it('a chosen track the player cannot decode is converted; the picture is the film, not the cover', () => {
    expect(decideStream({ player: 'ios', file, quality: 'automatic', audioStream: 1 })).toEqual({
      rung: 'copy',
      cause: 'audio-codec',
      video: { stream: 2, codec: 'h264' },
      audio: { stream: 1, convert: true },
    })
  })
  it('a browser cannot switch track by itself, a phone player can', () => {
    const two = { ...film('mp4', 'h264', 'aac') }
    const both = { ...two, streams: [...two.streams, stream(2, 'audio', 'aac')] }
    expect(ask('web', both, { audioStream: 2 })).toBe('copy (audio-track), sound copied')
    expect(ask('web', both, { audioStream: 1 })).toBe('original')
    expect(ask('ios', both, { audioStream: 2 })).toBe('original')
  })
  it('the file own default is carried, and a film without sound carries none', () => {
    const decision = decideStream({
      player: 'ios',
      file: { ...file, container: 'mkv' },
      quality: 'automatic',
    })
    expect(decision).toMatchObject({ rung: 'copy', audio: { stream: 3, convert: false } })
    const silent = { container: 'mkv', probed: true, streams: [stream(0, 'video', 'h264')] }
    expect(ask('ios', silent)).toBe('copy (container), sound none')
  })
  it.each([0, 4, 9])('track %i is not a sound track', (audioStream) => {
    expect(ask('ios', file, { audioStream })).toBe('refused unknown-audio-track (null)')
  })
})
