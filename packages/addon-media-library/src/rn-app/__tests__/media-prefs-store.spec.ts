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
  it('still-watching is off by default, asking after 3, subtitles in the classic look', () => {
    expect(DEFAULT_MEDIA_PREFS.stillWatching).toBe(false)
    expect(DEFAULT_MEDIA_PREFS.stillWatchingAfter).toBe(3)
    expect(DEFAULT_MEDIA_PREFS.subtitleLook.preset).toBe('classic')
  })
  it('reads the saved still-watching and subtitle look', () => {
    const look = { ...DEFAULT_MEDIA_PREFS.subtitleLook, preset: 'yellow', colour: 'yellow' }
    const prefs = parseMediaPrefs(
      JSON.stringify({ stillWatching: true, stillWatchingAfter: 2, subtitleLook: look }),
    )
    expect(prefs.stillWatching).toBe(true)
    expect(prefs.stillWatchingAfter).toBe(2)
    expect(prefs.subtitleLook).toEqual(look)
  })
  it('reads the size a device kept before the looks as a look, the middle one as nothing', () => {
    expect(parseMediaPrefs('{"subtitleSize":"large"}').subtitleLook.size).toBe(135)
    expect(parseMediaPrefs('{"subtitleSize":"medium"}').subtitleLook).toEqual(
      DEFAULT_MEDIA_PREFS.subtitleLook,
    )
  })
  it('rejects values outside the choices instead of trusting them', () => {
    const prefs = parseMediaPrefs(
      '{"stillWatching":"yes","stillWatchingAfter":9,"subtitleLook":{"preset":"huge"}}',
    )
    expect(prefs.stillWatching).toBe(false)
    expect(prefs.stillWatchingAfter).toBe(3)
    expect(prefs.subtitleLook).toEqual(DEFAULT_MEDIA_PREFS.subtitleLook)
  })
  it('a non-object JSON is the default', () => {
    expect(parseMediaPrefs('[1,2]')).toEqual(DEFAULT_MEDIA_PREFS)
  })
})
