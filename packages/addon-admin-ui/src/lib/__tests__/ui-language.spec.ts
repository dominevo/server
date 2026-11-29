import { describe, expect, it } from 'vitest'

import { resolveUiLanguage } from '../ui-language'

describe('resolveUiLanguage', () => {
  it('lets the profile language beat the browser', () => {
    expect(resolveUiLanguage({ profile: 'it', browser: 'en-US' })).toBe('it')
    expect(resolveUiLanguage({ profile: 'en', browser: 'it-IT' })).toBe('en')
  })

  it('follows the browser when the profile is unset (null or absent)', () => {
    expect(resolveUiLanguage({ profile: null, browser: 'it-IT' })).toBe('it')
    expect(resolveUiLanguage({ browser: 'it' })).toBe('it')
  })

  it('falls back to the default when neither is a shipped locale', () => {
    expect(resolveUiLanguage({ profile: null, browser: 'de-DE' })).toBe('en')
    expect(resolveUiLanguage({ profile: 'xx', browser: null })).toBe('en')
    expect(resolveUiLanguage({})).toBe('en')
  })
})
