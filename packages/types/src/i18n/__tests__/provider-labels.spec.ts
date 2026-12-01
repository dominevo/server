import { describe, expect, it } from 'vitest'
import { keyedLabel, keyedLabelText } from '../keyed-label.js'
import { frameworkCatalogLookup } from '../framework-catalogs-node.js'
import { PROVIDER_LABELS } from '../provider-labels.js'

describe('provider fault and consumable words (planning#851)', () => {
  const italian = frameworkCatalogLookup('it')

  it.each(
    Object.entries(PROVIDER_LABELS),
  )('%s is translated to Italian, keeping its placeholders', (_name, phrase) => {
    const text = keyedLabelText(phrase.en, { labelKey: phrase.key }, italian)
    expect(text).not.toBe(phrase.en)
    const placeholders = (s: string) => s.match(/\{\w+\}/g) ?? []
    expect(placeholders(text)).toEqual(placeholders(phrase.en))
  })

  it('fills the placeholders of the catalog text from the params, in either language', () => {
    const label = keyedLabel(PROVIDER_LABELS.homecomFault, { code: '4711' })
    expect(label.label).toBe('HomeCom fault 4711')
    expect(keyedLabelText(label.label, label, italian)).toBe('Guasto HomeCom 4711')
  })

  it('a label with no key, or an English lookup, is the English text', () => {
    expect(keyedLabelText('Odd thing', {}, italian)).toBe('Odd thing')
    const { label, labelKey } = keyedLabel(PROVIDER_LABELS.veluxUnreachable)
    expect(keyedLabelText(label, { labelKey }, frameworkCatalogLookup('en'))).toBe(
      'Gateway unreachable',
    )
  })
})
