// @vitest-environment jsdom
/**
 * Tracks of one language are told apart (planning#1798): by their own title, by the Chinese variant
 * it marks, and without a title by forced, hearing impaired, format and number.
 */
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup } from '@testing-library/react'
import { MediaTrackSheet } from '../MediaTrackSheet.js'
import { mountScreen } from './mount.js'
import { translatorFor } from '../i18n/index.js'
import { findTrack, storedTracks, trackRef } from '../media-start-tracks.js'
import { trackLabels, trackWords, type PlayerTrack } from '../media-tracks.js'

const words = trackWords(translatorFor('en'))
const labels = (tracks: readonly Omit<PlayerTrack, 'index'>[], locale = 'en'): readonly string[] =>
  trackLabels(
    tracks.map((track, index) => ({ ...track, index })),
    locale,
    locale === 'en' ? words : trackWords(translatorFor(locale)),
  )
const chi = (title: string, format = 'SRT') => ({ language: 'chi', title, format })

describe('the names of a list of tracks', () => {
  const three = [chi('chs[AAA]', 'ASS'), chi('chs[BBB]'), chi('cht[BBB]')]

  it('says the Chinese variant, and keeps the source only where two would read the same', () => {
    expect(labels(three)).toEqual([
      'Chinese (simplified) · AAA',
      'Chinese (simplified) · BBB',
      'Chinese (traditional)',
    ])
    expect(labels(three, 'it')).toEqual([
      'Cinese (semplificato) · AAA',
      'Cinese (semplificato) · BBB',
      'Cinese (tradizionale)',
    ])
  })

  it.each([
    ['zh-Hans', 'Chinese (simplified)'],
    ['zh_hans', 'Chinese (simplified)'],
    ['SC', 'Chinese (simplified)'],
    ['[zh-Hant]', 'Chinese (traditional)'],
    ['TC', 'Chinese (traditional)'],
    ['Scratch', 'Chinese · Scratch'],
  ])('reads the mark %s', (title, name) => {
    expect(labels([chi(title)])).toEqual([name])
  })

  it('reads no variant mark on a track of another language', () => {
    expect(labels([{ language: 'eng', title: 'SC' }])).toEqual(['English · SC'])
  })

  it('tells tracks without a title apart by flag, then format, then number', () => {
    const ita = (more: Partial<PlayerTrack> = {}) => ({ language: 'ita', format: 'SRT', ...more })
    expect(labels([ita(), ita({ forced: true }), ita({ hearingImpaired: true })])).toEqual([
      'Italian',
      'Italian · Forced',
      'Italian · Hearing impaired',
    ])
    expect(labels([ita(), ita({ format: 'ASS' })])).toEqual(['Italian · SRT', 'Italian · ASS'])
    expect(labels([ita(), ita(), ita({ forced: true })])).toEqual([
      'Italian',
      'Italian 2',
      'Italian · Forced',
    ])
  })

  it('says a mark every time, and not a second time as a flag', () => {
    expect(
      labels([
        { language: 'it', marks: ['Forced'], forced: true },
        { language: 'it', marks: [] },
      ]),
    ).toEqual(['Italian · Forced', 'Italian'])
  })

  it('numbers what says no language', () => {
    expect(labels([{}, {}])).toEqual(['Track 1', 'Track 2'])
  })
})

describe('the sheet of a title', () => {
  afterEach(cleanup)

  it('lists the three under names of their own', () => {
    const view = mountScreen(
      createElement(MediaTrackSheet, {
        audioTracks: [],
        textTracks: [chi('chs[AAA]', 'ASS'), chi('chs[BBB]'), chi('cht[BBB]')].map(
          (track, index) => ({ ...track, index }),
        ),
        audio: null,
        text: null,
        onAudio: () => undefined,
        onText: () => undefined,
        onClose: () => undefined,
      }),
    )
    for (const name of [
      'Chinese (simplified) · AAA',
      'Chinese (simplified) · BBB',
      'Chinese (traditional)',
    ])
      expect(view.getByText(name)).toBeTruthy()
  })
})

describe('a track picked among three of one language', () => {
  const stream = (index: number, title: string, codec: string) => ({
    index,
    kind: 'subtitle' as const,
    codec,
    profile: null,
    language: 'chi',
    channels: null,
    bitDepth: null,
    hdr: null,
    width: null,
    height: null,
    isDefault: false,
    isForced: false,
    title,
    isHearingImpaired: false,
  })
  const file = {
    container: 'mkv',
    sizeBytes: 1,
    durationMs: 1,
    probed: true,
    streams: [
      stream(2, 'chs[AAA]', 'ass'),
      stream(3, 'chs[BBB]', 'subrip'),
      stream(4, 'cht[BBB]', 'subrip'),
    ],
  }

  it('is listed with its title and found again in the list of the player', () => {
    const stored = storedTracks(file, 'subtitle')
    expect(labels(stored)).toEqual([
      'Chinese (simplified) · AAA',
      'Chinese (simplified) · BBB',
      'Chinese (traditional)',
    ])
    const ref = trackRef(stored, 2)
    const player = [5, 6, 7].map((index) => ({ index, language: 'zh' }))
    expect(ref === null ? null : findTrack(player, ref)).toBe(7)
  })
})
