import { describe, expect, it } from 'vitest'
import { tmdbLanguageOf } from '../tmdb.js'

describe('tmdbLanguageOf', () => {
  it('maps a content language to the tag TMDB is asked in', () => {
    expect(tmdbLanguageOf('en')).toBe('en-US')
    expect(tmdbLanguageOf('zh')).toBe('zh-CN')
    expect(tmdbLanguageOf('de')).toBe('de')
    expect(tmdbLanguageOf('it')).toBe('it')
  })
})
