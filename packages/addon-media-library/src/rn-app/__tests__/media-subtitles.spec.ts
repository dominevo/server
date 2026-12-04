import { describe, expect, it } from 'vitest'
import { SelectedTrackType } from 'react-native-video'
import {
  clampSubtitleDelay,
  externalLabel,
  externalSelection,
  externalSubtitlePath,
  externalTextTrack,
  formatSubtitleDelay,
  isExternalTrackTitle,
  stepSubtitleDelay,
  type ExternalSubtitle,
} from '../media-subtitles.js'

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
  it('labels with the language and the file label', () => {
    expect(externalLabel(sub, 'en', (n) => `Track ${n}`)).toBe('Italian')
    expect(externalLabel({ ...sub, label: 'SDH', language: null }, 'en', (n) => `Track ${n}`)).toBe(
      'SDH',
    )
  })
})
