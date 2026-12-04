import { describe, expect, it } from 'vitest'
import { EN, IT, translatorFor } from '../i18n/index.js'
import { NC_SECTIONS, SNOOZE_DURATIONS } from '../nc-model.js'

describe('the app strings', () => {
  it('has the same keys in English and Italian', () => {
    expect(Object.keys(IT.strings).sort()).toEqual(Object.keys(EN.strings).sort())
  })

  it('resolves every section label and snooze duration, and fills slots', () => {
    const t = translatorFor('en')
    for (const s of NC_SECTIONS) expect(t(s.labelKey)).not.toBe(s.labelKey)
    for (const d of SNOOZE_DURATIONS) expect(t(d.labelKey)).not.toBe(d.labelKey)
    expect(t('app.snooze.endsIn', { label: '5 min' })).toBe('Ends in 5 min')
  })

  it('answers in Italian for it and falls back to English for another language', () => {
    expect(translatorFor('it')('app.save')).toBe(IT.strings['app.save'])
    expect(translatorFor('de')('app.save')).toBe(EN.strings['app.save'])
  })
})
