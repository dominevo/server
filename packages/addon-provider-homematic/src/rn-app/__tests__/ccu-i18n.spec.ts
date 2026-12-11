import { describe, expect, it } from 'vitest'
import { WATCHDOG_FAULTS } from '../../homematic-fault-mapping.js'
import { WATCHDOG_KEYS } from '../../homematic-watchdog-keys.js'
import { EN, IT, translatorFor } from '../i18n/index.js'
import { CCU_SECTIONS } from '../ccu-sections.js'

describe('the app strings', () => {
  it('has the same keys in English and Italian', () => {
    expect(Object.keys(IT.strings).sort()).toEqual(Object.keys(EN.strings).sort())
  })

  it('resolves every section label and fills slots and plurals', () => {
    const t = translatorFor('en')
    for (const section of CCU_SECTIONS) expect(t(section.labelKey)).not.toBe(section.labelKey)
    expect(t('pairing.statusOpen', { seconds: 12 })).toBe('Open, 12 s left')
    expect(t('app.devicesCount', { count: 1 })).toBe('1 device')
    expect(t('app.devicesCount', { count: 3 })).toBe('3 devices')
  })

  it('answers in Italian for it and falls back to English for a language it has no catalog for', () => {
    expect(translatorFor('it')('page.tabDevices')).toBe(IT.strings['page.tabDevices'])
    expect(translatorFor('de')('page.tabDevices')).toBe(EN.strings['page.tabDevices'])
  })
})

describe('the watchdog keys the app resets', () => {
  it('are the keys of the fault mapping, so a new watchdog fault cannot lose its Reset button', () => {
    expect([...WATCHDOG_KEYS].sort()).toEqual(WATCHDOG_FAULTS.map((rule) => rule.key).sort())
  })
})
