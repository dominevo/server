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

describe('the "Playing on" bar', () => {
  // One line beside a picture and a button on a phone: a long lead-in cuts the TV's name off.
  const BAR_LEAD_MAX = 12
  it('leads into the name of the TV in few letters, in every language', () => {
    for (const catalog of [EN, IT]) {
      const lead = (catalog.strings['media.cast.barOn'] ?? '').replace('{{name}}', '')
      expect(lead.length).toBeGreaterThan(0)
      expect(lead.length).toBeLessThanOrEqual(BAR_LEAD_MAX)
    }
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
