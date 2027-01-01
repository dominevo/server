import { MEDIA_FOLDER_REFUSALS, MEDIA_MOVE_REASONS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { EN, IT, translatorFor } from '../i18n/index.js'
import { createTranslate, type MediaCatalog } from '../i18n/translate.js'
import { MEDIA_SECTIONS } from '../media-routes.js'
import { withAlpha } from '../media-tokens.js'

describe('the media catalogs', () => {
  it('Italian carries exactly the English keys', () => {
    expect(Object.keys(IT.strings).sort()).toEqual(Object.keys(EN.strings).sort())
  })
  it('every section label resolves', () => {
    const t = translatorFor('en')
    for (const s of MEDIA_SECTIONS) expect(t(s.labelKey)).not.toBe(s.labelKey)
  })
  it('an Italian key differs from English for a translated string', () => {
    expect(translatorFor('it')('media.nav.series')).not.toBe(
      translatorFor('en')('media.nav.series'),
    )
  })
})

describe('what moving a title can answer', () => {
  it.each([
    ['media.files.refusal', MEDIA_MOVE_REASONS],
    ['media.files.folderRefusal', MEDIA_FOLDER_REFUSALS],
  ])('has a sentence for every %s', (prefix, values) => {
    for (const catalog of [EN, IT]) {
      expect(values.filter((value) => catalog.strings[`${prefix}.${value}`] === undefined)).toEqual(
        [],
      )
    }
  })
})

describe('the "Playing on" bar', () => {
  it('says playing or paused with the name of the TV, in the agreed words', () => {
    expect(IT.strings['media.cast.playingOn']).toBe('In riproduzione su {{name}}')
    expect(IT.strings['media.cast.pausedOn']).toBe('In pausa su {{name}}')
    expect(EN.strings['media.cast.playingOn']).toBe('Playing on {{name}}')
    expect(EN.strings['media.cast.pausedOn']).toBe('Paused on {{name}}')
  })

  it('has no shorter wording of its own', () => {
    for (const catalog of [EN, IT]) expect(catalog.strings['media.cast.barOn']).toBeUndefined()
  })
})

describe('createTranslate', () => {
  const en: MediaCatalog = {
    locale: 'en',
    strings: { 'a.b_one': '{{count}} item', 'a.b_other': '{{count}} items', 'a.c': 'Hi {{name}}' },
  }
  it('picks the plural form and fills the slots', () => {
    const t = createTranslate(en, en)
    expect(t('a.b', { count: 1 })).toBe('1 item')
    expect(t('a.b', { count: 3 })).toBe('3 items')
    expect(t('a.c', { name: 'Ann' })).toBe('Hi Ann')
  })
  it('falls back to English, then to the key', () => {
    const t = createTranslate({ locale: 'it', strings: {} }, en)
    expect(t('a.c', { name: 'X' })).toBe('Hi X')
    expect(t('missing.key')).toBe('missing.key')
  })
  it('an unknown language reads English', () => {
    expect(translatorFor('de')('media.nav.home')).toBe(translatorFor('en')('media.nav.home'))
  })
})

describe('withAlpha', () => {
  it('turns a hex colour into rgba and leaves others alone', () => {
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)')
    expect(withAlpha('#f00', 1)).toBe('rgba(255, 0, 0, 1)')
    expect(withAlpha('rgba(1,2,3,1)', 0.5)).toBe('rgba(1,2,3,1)')
  })
})
