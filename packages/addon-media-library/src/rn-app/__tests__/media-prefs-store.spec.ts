import { describe, expect, it } from 'vitest'
import { DEFAULT_MEDIA_PREFS, parseMediaPrefs } from '../media-prefs-store.js'

describe('parseMediaPrefs', () => {
  it('reads the language preferences', () => {
    expect(
      parseMediaPrefs('{"autoplayNext":false,"audioLanguage":"it","subtitleLanguage":"en"}'),
    ).toEqual({
      ...DEFAULT_MEDIA_PREFS,
      autoplayNext: false,
      audioLanguage: 'it',
      subtitleLanguage: 'en',
    })
  })
  it('keeps a value saved before the languages existed', () => {
    expect(parseMediaPrefs('{"autoplayNext":false}')).toEqual({
      ...DEFAULT_MEDIA_PREFS,
      autoplayNext: false,
    })
  })
  it('falls back to the default on garbage', () => {
    expect(parseMediaPrefs('nope')).toEqual(DEFAULT_MEDIA_PREFS)
  })
})

describe('parseMediaPrefs — the player additions', () => {
  it('still-watching is off by default, asking after 3, subtitles medium', () => {
    expect(DEFAULT_MEDIA_PREFS.stillWatching).toBe(false)
    expect(DEFAULT_MEDIA_PREFS.stillWatchingAfter).toBe(3)
    expect(DEFAULT_MEDIA_PREFS.subtitleSize).toBe('medium')
  })
  it('reads the saved still-watching and subtitle size', () => {
    const prefs = parseMediaPrefs(
      '{"stillWatching":true,"stillWatchingAfter":2,"subtitleSize":"large"}',
    )
    expect(prefs.stillWatching).toBe(true)
    expect(prefs.stillWatchingAfter).toBe(2)
    expect(prefs.subtitleSize).toBe('large')
  })
  it('rejects values outside the choices instead of trusting them', () => {
    const prefs = parseMediaPrefs(
      '{"stillWatching":"yes","stillWatchingAfter":9,"subtitleSize":"huge"}',
    )
    expect(prefs.stillWatching).toBe(false)
    expect(prefs.stillWatchingAfter).toBe(3)
    expect(prefs.subtitleSize).toBe('medium')
  })
  it('a non-object JSON is the default', () => {
    expect(parseMediaPrefs('[1,2]')).toEqual(DEFAULT_MEDIA_PREFS)
  })
})
