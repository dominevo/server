import { describe, expect, it } from 'vitest'
import { SelectedTrackType } from 'react-native-video'
import {
  clampSubtitleDelay,
  externalNames,
  externalSelection,
  externalSubtitlePath,
  externalTextTrack,
  formatSubtitleDelay,
  isExternalTrackTitle,
  stepSubtitleDelay,
  withExternalTrack,
  type ExternalSubtitle,
} from '../media-subtitles.js'
import { translatorFor } from '../i18n/index.js'
import { trackWords } from '../media-tracks.js'

const sub: ExternalSubtitle = {
  id: 's1',
  language: 'ita',
  forced: false,
  format: 'srt',
  label: 'Italian',
  path: '/addon/media-library/subtitle/i1/s1',
}

describe('subtitle delay', () => {
  it('steps by 0.1 s and clamps at 600 s', () => {
    expect(stepSubtitleDelay(0, 1)).toBe(100)
    expect(stepSubtitleDelay(100, -1)).toBe(0)
    expect(stepSubtitleDelay(-200, -1)).toBe(-300)
    expect(stepSubtitleDelay(600_000, 1)).toBe(600_000)
    expect(clampSubtitleDelay(-900_000)).toBe(-600_000)
  })
  it('formats with a sign', () => {
    expect(formatSubtitleDelay(300)).toBe('+0.3 s')
    expect(formatSubtitleDelay(-1200)).toBe('-1.2 s')
    expect(formatSubtitleDelay(0)).toBe('0.0 s')
  })
})

describe('externalSubtitlePath', () => {
  it('carries the delay as offsetMs and nothing for zero', () => {
    expect(externalSubtitlePath(sub.path, 0)).toBe(sub.path)
    expect(externalSubtitlePath(sub.path, -300)).toBe(`${sub.path}?offsetMs=-300`)
    expect(externalSubtitlePath(`${sub.path}?x=1`, 100)).toBe(`${sub.path}?x=1&offsetMs=100`)
  })
})

describe('external track', () => {
  it('is a vtt text track titled by its id, selected by that title', () => {
    const track = externalTextTrack(sub, 'https://hub/s1?offsetMs=100')
    expect(track).toEqual({
      title: 'dominevo-ext:s1',
      language: 'it',
      type: 'text/vtt',
      uri: 'https://hub/s1?offsetMs=100',
    })
    expect(isExternalTrackTitle(track.title)).toBe(true)
    expect(isExternalTrackTitle('Italiano')).toBe(false)
    expect(externalSelection('s1')).toEqual({
      type: SelectedTrackType.TITLE,
      value: 'dominevo-ext:s1',
    })
  })
  it('names the files of a list by language and label, and tells two alike apart', () => {
    const words = {
      numbered: (n: number) => `Track ${n}`,
      forced: 'Forced',
      hearingImpaired: 'Hearing impaired',
      chineseSimplified: 'Chinese (simplified)',
      chineseTraditional: 'Chinese (traditional)',
    }
    expect(externalNames([sub], 'en', words)).toEqual(['Italian'])
    expect(externalNames([{ ...sub, label: 'SDH', language: null }], 'en', words)).toEqual(['SDH'])
    expect(externalNames([sub, { ...sub, id: 's2', forced: true }], 'en', words)).toEqual([
      'Italian',
      'Italian · Forced',
    ])
  })
  it('says the language once, and the service of a file fetched online instead of its number', () => {
    const words = trackWords(translatorFor('en'))
    const names = (label: string, language: string | null, forced = false) =>
      externalNames([{ ...sub, label, language, forced }], 'it', words)
    expect(names('it os123456', 'it')).toEqual(['Italiano · OpenSubtitles'])
    expect(names('it', 'it')).toEqual(['Italiano'])
    expect(names('ita sdh forced', 'ita', true)).toEqual(['Italiano · sdh · Forced'])
  })
})

describe('withExternalTrack', () => {
  const base = { uri: 'https://hub/file', headers: { Authorization: 'Bearer t' } }
  const track = externalTextTrack(sub, 'https://hub/s1')
  it('hands the track to the player under the credential of the video source', () => {
    const source = withExternalTrack(base, track, { Authorization: 'Bearer t' })
    expect(source.headers).toEqual({ Authorization: 'Bearer t' })
    expect(source.textTracks).toEqual([track])
    // the player ignores a track's own headers: none is invented
    expect(Object.keys(source.textTracks?.[0] ?? {})).not.toContain('headers')
  })
  it('leaves the track out when it would be fetched without the file credential', () => {
    expect(withExternalTrack(base, track, undefined)).toBe(base)
    expect(withExternalTrack(base, track, { Authorization: 'Bearer other' })).toBe(base)
  })
  it('needs no credential when neither side has one', () => {
    expect(withExternalTrack({ uri: 'u' }, track, undefined).textTracks).toEqual([track])
    expect(withExternalTrack(base, null, undefined)).toBe(base)
  })
})
