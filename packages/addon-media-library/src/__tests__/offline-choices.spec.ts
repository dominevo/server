import type { LibraryStream } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { copyIdOf, offeredSubtitles, offlineVideo, reducedChoices } from '../offline/choices.js'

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
  language: kind === 'video' ? null : 'eng',
  channels: null,
  bitDepth: kind === 'video' ? 8 : null,
  hdr: null,
  width: null,
  height: null,
  isDefault: index === 1,
  isForced: false,
  title: null,
  isHearingImpaired: false,
  ...more,
})

const VIDEO = stream(0, 'video', 'h264')
const film = (container: string, ...rest: LibraryStream[]) => ({
  container,
  probed: true,
  streams: [VIDEO, ...rest],
})

describe('what a phone takes offline', () => {
  it('takes a file the phone plays as it is', () => {
    const decided = offlineVideo(film('mp4', stream(1, 'audio', 'aac')), 'ios', [])
    expect(decided).toEqual({ ok: true, video: null })
  })

  it('copies the picture into an MP4 when only the container stands in the way', () => {
    const decided = offlineVideo(film('mkv', stream(1, 'audio', 'aac')), 'ios', [])
    expect(decided).toMatchObject({
      ok: true,
      video: { stream: 0, codec: 'h264', audio: [{ stream: 1, convert: false }] },
    })
  })

  it('converts only the chosen sounds the phone cannot take', () => {
    const sounds = [stream(1, 'audio', 'aac'), stream(2, 'audio', 'dts')]
    const decided = offlineVideo(film('mkv', ...sounds), 'ios', [2, 1])
    expect(decided).toMatchObject({
      ok: true,
      video: {
        audio: [
          { stream: 1, convert: false },
          { stream: 2, convert: true },
        ],
      },
    })
  })

  it('offers nothing where only a new picture would do', () => {
    const odd = { container: 'mkv', probed: true, streams: [stream(0, 'video', 'vp9')] }
    expect(offlineVideo(odd, 'ios', [])).toEqual({
      ok: false,
      reason: 'picture-conversion-needed',
    })
  })

  it('offers nothing of a file nobody probed, and refuses a track it does not have', () => {
    expect(offlineVideo({ container: null, probed: false, streams: [] }, 'ios', [])).toEqual({
      ok: false,
      reason: 'not-probed',
    })
    expect(offlineVideo(film('mp4', stream(1, 'audio', 'aac')), 'ios', [9])).toEqual({
      ok: false,
      reason: 'unknown-track',
    })
  })

  it('names the text subtitles inside and beside the film, and no picture subtitle', () => {
    const offered = offeredSubtitles(
      film('mkv', stream(2, 'subtitle', 'subrip'), stream(3, 'subtitle', 'hdmv_pgs_subtitle')),
      [{ id: 'a1', path: '/x', format: 'srt', language: 'it', forced: false }],
    )
    expect(offered.map((s) => s.id)).toEqual(['track-2', 'file-a1'])
  })

  it('gives the same copy for the same ask, and another for other bytes', () => {
    const ask = {
      itemId: 'm',
      choice: 'original' as const,
      video: null,
      subtitles: ['b', 'a'],
      size: 1,
      mtimeMs: 2,
    }
    expect(copyIdOf(ask)).toBe(copyIdOf({ ...ask, subtitles: ['a', 'b'] }))
    expect(copyIdOf(ask)).not.toBe(copyIdOf({ ...ask, mtimeMs: 3 }))
  })
})

describe('a smaller copy (good is 720p, light is 480p)', () => {
  const large = (more: Partial<LibraryStream> = {}) => ({
    container: 'mkv',
    probed: true,
    streams: [
      stream(0, 'video', 'hevc', { width: 3840, height: 2160, ...more }),
      stream(1, 'audio', 'dts'),
      stream(2, 'audio', 'aac', { language: 'ita' }),
    ],
  })

  it('is offered only for a film larger than it', () => {
    expect(reducedChoices(large())).toEqual(['good', 'light'])
    expect(reducedChoices(large({ width: 1280, height: 720 }))).toEqual(['light'])
    expect(reducedChoices(large({ width: 720, height: 480 }))).toEqual([])
    // A hub that makes no smaller picture offers none of any film.
    expect(reducedChoices(large(), false)).toEqual([])
    expect(offlineVideo(large({ width: 1280, height: 720 }), 'ios', [], 'good')).toEqual({
      ok: false,
      reason: 'picture-conversion-needed',
    })
  })

  it('names the rendition, and every chosen sound is made stereo AAC', () => {
    expect(offlineVideo(large(), 'ios', [2, 1], 'light')).toEqual({
      ok: true,
      video: {
        ...{ stream: 0, codec: 'h264', rendition: '480p', tonemap: false },
        audio: [
          { stream: 1, convert: true, language: 'eng' },
          { stream: 2, convert: true, language: 'ita' },
        ],
      },
    })
  })

  it('takes the first sound when none was chosen, and refuses one that is not there', () => {
    expect(offlineVideo(large(), 'ios', [], 'good')).toMatchObject({
      video: { rendition: '720p', audio: [{ stream: 1 }] },
    })
    expect(offlineVideo(large(), 'ios', [9], 'good')).toEqual({
      ok: false,
      reason: 'unknown-track',
    })
  })

  it('an HDR film is mapped to SDR; Dolby Vision offers no smaller copy', () => {
    expect(offlineVideo(large({ bitDepth: 10, hdr: 'hdr10' }), 'ios', [], 'good')).toMatchObject({
      video: { tonemap: true },
    })
    expect(reducedChoices(large({ bitDepth: 10, hdr: 'dolby-vision' }))).toEqual([])
  })

  it('a good and a light copy of one film are two copies', () => {
    const idOf = (choice: 'good' | 'light') => {
      const decided = offlineVideo(large(), 'ios', [], choice)
      if (!decided.ok) throw new Error('not offered')
      return copyIdOf({
        ...{ itemId: 'm', choice, video: decided.video, subtitles: [], size: 1, mtimeMs: 1 },
      })
    }
    expect(idOf('good')).not.toBe(idOf('light'))
  })
})
