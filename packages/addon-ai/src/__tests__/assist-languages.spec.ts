/** Declared languages against the asked ones: primary subtag both ways, the script apart. */
import { describe, expect, it } from 'vitest'
import { firstUnsupportedLanguage, languageServes } from '../assist/languages.js'

describe('a declared language serves an asked one', () => {
  it.each([
    // declared, asked
    ['de', 'de'],
    ['de', 'de-DE'],
    ['de', 'de-AT'],
    ['de-DE', 'de'],
    ['de-DE', 'de-AT'],
    ['DE-de', 'de-CH'],
    ['en-US', 'en-GB'],
    ['pt-BR', 'pt-PT'],
    ['zh', 'zh-Hans'],
    ['zh', 'zh-Hant'],
    ['zh', 'zh-TW'],
    ['zh-Hans', 'zh'],
    ['zh-Hans', 'zh-Hans-CN'],
    ['zh-Hans', 'zh-CN'],
    ['zh-Hans', 'zh-SG'],
    ['zh-Hant', 'zh-TW'],
    ['zh-Hant', 'zh-HK'],
    ['zh-TW', 'zh-Hant'],
    ['zh-TW', 'zh-HK'],
    ['sr-Latn', 'sr'],
  ])('%s serves %s', (declared, asked) => {
    expect(languageServes(declared, asked)).toBe(true)
  })

  it.each([
    ['de', 'en'],
    ['de-DE', 'nl-NL'],
    ['zh-Hans', 'zh-Hant'],
    ['zh-Hant', 'zh-Hans'],
    ['zh-Hans', 'zh-TW'],
    ['zh-Hans', 'zh-HK'],
    ['zh-Hant', 'zh-CN'],
    ['zh-CN', 'zh-TW'],
    ['zh-TW', 'zh-Hans-CN'],
    ['sr-Latn', 'sr-Cyrl'],
    ['', 'de'],
    ['de', ''],
    ['x', 'x'],
  ])('%s does not serve %s', (declared, asked) => {
    expect(languageServes(declared, asked)).toBe(false)
  })
})

describe('the languages of one call', () => {
  it('a model that declares none is tried with every language', () => {
    expect(firstUnsupportedLanguage(null, ['de', 'xx'])).toBeNull()
  })

  it('names the first asked language nothing declared serves', () => {
    expect(firstUnsupportedLanguage(['en', 'de-DE'], ['de-AT', 'en-GB'])).toBeNull()
    expect(firstUnsupportedLanguage(['en', 'de-DE'], ['en', 'it', 'fr'])).toBe('it')
    expect(firstUnsupportedLanguage([], ['en'])).toBe('en')
  })
})
