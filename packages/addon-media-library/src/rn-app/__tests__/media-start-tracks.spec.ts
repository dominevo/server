/**
 * What a title's page says of its file, and how a track picked there is found again in the list
 * the player reports.
 */
import { describe, expect, it } from 'vitest'
import type { MediaItemDetail } from '@dominevo/types'
import { fileFacts } from '../media-file-facts.js'
import { findTrack, storedTracks, trackRef, withStartPick } from '../media-start-tracks.js'

type File = NonNullable<MediaItemDetail['file']>
type Stream = File['streams'][number]
const stream = (
  kind: Stream['kind'],
  language: string | null,
  over: Partial<Stream> = {},
): Stream => ({
  index: 0,
  kind,
  codec: kind === 'video' ? 'h264' : kind === 'audio' ? 'aac' : 'subrip',
  profile: null,
  language,
  channels: null,
  bitDepth: null,
  hdr: null,
  width: null,
  height: null,
  isDefault: false,
  isForced: false,
  title: null,
  isHearingImpaired: false,
  ...over,
})
const file = (streams: readonly Stream[], probed = true): File => ({
  container: 'matroska',
  sizeBytes: 1,
  durationMs: 1,
  probed,
  streams: [...streams],
})
const words = { unnamed: (n: number) => `${n} without a language`, none: 'None' }
const facts = (f: File | null, external: MediaItemDetail['externalSubtitles'] = []) =>
  fileFacts({ file: f, externalSubtitles: external }, 'en', words)

describe('the facts of a file', () => {
  it('names the picture and each language once, files beside the title included', () => {
    const answered = facts(
      file([
        stream('video', null, { height: 1080 }),
        stream('audio', 'ita'),
        stream('audio', 'it'),
        stream('audio', 'eng'),
        stream('audio', null),
        stream('subtitle', 'ita'),
      ]),
      [{ id: 'x', language: 'en', forced: false, format: 'srt', label: 'x', path: '/x' }],
    )
    expect(answered).toEqual([
      { key: 'video', value: '1080p' },
      { key: 'audio', value: 'Italian, English, 1 without a language' },
      { key: 'subtitles', value: 'Italian, English' },
    ])
  })

  it('a file that was read and has no subtitles says none; one not read yet says nothing', () => {
    const read = file([stream('video', null, { height: 2160 }), stream('audio', 'it')])
    expect(facts(read).at(-1)).toEqual({ key: 'subtitles', value: 'None' })
    expect(facts({ ...read, probed: false })).toEqual([])
    expect(facts(null)).toEqual([])
    expect(fileFacts(undefined, 'en', words)).toEqual([])
  })

  it('a picture of unknown height has no line of its own', () => {
    expect(facts(file([stream('video', null)])).map((fact) => fact.key)).toEqual([
      'audio',
      'subtitles',
    ])
  })
})

describe('a track picked before the start', () => {
  const stored = storedTracks(
    file([
      stream('subtitle', 'ita', { codec: 'hdmv_pgs_subtitle' }),
      stream('subtitle', 'ita'),
      stream('subtitle', 'eng'),
      stream('subtitle', 'ita'),
    ]),
    'subtitle',
  )

  it('leaves out the subtitles drawn as pictures, and a file not read has no tracks', () => {
    expect(stored.map((track) => track.language)).toEqual(['ita', 'eng', 'ita'])
    expect(storedTracks(file([stream('audio', 'it')], false), 'audio')).toEqual([])
  })

  it('is found by its language and its place among that language, not by its number', () => {
    const ref = trackRef(stored, 2)
    expect(ref).toEqual({ language: 'it', nth: 1 })
    const reported = [
      { index: 4, language: 'en' },
      { index: 5, language: 'it' },
      { index: 7, language: 'it-IT' },
    ]
    expect(ref === null ? null : findTrack(reported, ref)).toBe(7)
    expect(findTrack(reported, { language: 'ja', nth: 0 })).toBeNull()
  })

  it('is laid over the preferred tracks one half at a time', () => {
    const tracks = [
      { index: 0, language: 'it' },
      { index: 1, language: 'en' },
    ]
    const base = { audio: 0, text: 1 }
    expect(withStartPick(base, undefined, tracks, tracks)).toEqual({ ...base, externalId: null })
    expect(withStartPick(base, { audio: { language: 'en', nth: 0 } }, tracks, tracks)).toEqual({
      audio: 1,
      text: 1,
      externalId: null,
    })
    expect(withStartPick(base, { subtitles: { kind: 'off' } }, tracks, tracks).text).toBeNull()
    expect(withStartPick(base, { subtitles: { kind: 'file', id: 'f' } }, tracks, tracks)).toEqual({
      audio: 0,
      text: null,
      externalId: 'f',
    })
    // a track the player does not report falls back to the preferred one
    expect(withStartPick(base, { audio: { language: 'ja', nth: 0 } }, tracks, tracks).audio).toBe(0)
  })
})
