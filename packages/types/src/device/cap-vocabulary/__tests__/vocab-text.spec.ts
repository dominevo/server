import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearFrameworkStore, installFrameworkCatalog } from '../../../i18n/framework-store.js'
import { englishVocabText, vocabTextFor } from '../vocab-text.js'
import { renderVocabPhrase } from '../resolve.js'
import type { Phrase } from '../../../i18n/phrase.js'
import type { CatalogLookup } from '../../../i18n/translation.js'

const PHRASE: Phrase = { key: 'vocab:spec.turnOn', en: 'Turn on {name}' }
const ITALIAN: CatalogLookup = (ns, key) =>
  ns === 'vocab' && key === 'spec.turnOn' ? 'Accendi {name}' : undefined

describe('VocabText reader', () => {
  beforeEach(() => installFrameworkCatalog('vocab', 'it', { 'spec.turnOn': 'Accendi {name}' }))
  afterEach(() => clearFrameworkStore())

  it('reads the text in its language', () => {
    expect(vocabTextFor('en').text(PHRASE)).toBe('Turn on {name}')
    expect(vocabTextFor('it', ITALIAN).text(PHRASE)).toBe('Accendi {name}')
    expect(englishVocabText.text(PHRASE)).toBe('Turn on {name}')
  })

  it('renders placeholders and leaves an unknown one visible', () => {
    expect(vocabTextFor('it', ITALIAN).render(PHRASE, { name: 'Luce' })).toBe('Accendi Luce')
    expect(vocabTextFor('en').render(PHRASE, {})).toBe('Turn on {name}')
  })

  it('lists the text in every language, English first', () => {
    expect(vocabTextFor('it', ITALIAN).all(PHRASE)).toEqual(['Turn on {name}', 'Accendi {name}'])
  })

  it('renderVocabPhrase keeps its contract on top of the reader', () => {
    expect(renderVocabPhrase(PHRASE, 'it', { name: 'Luce' })).toBe('Accendi Luce')
  })
})
