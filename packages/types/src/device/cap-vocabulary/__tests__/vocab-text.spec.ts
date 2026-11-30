import { describe, expect, it } from 'vitest'
import { englishVocabText, vocabTextFor } from '../vocab-text.js'
import { renderVocabPhrase } from '../resolve.js'
import { t } from '../l10n.js'

const PHRASE = t('Turn on {name}', 'Accendi {name}')

describe('VocabText reader', () => {
  it('reads the text in its language', () => {
    expect(vocabTextFor('en').text(PHRASE)).toBe('Turn on {name}')
    expect(vocabTextFor('it').text(PHRASE)).toBe('Accendi {name}')
    expect(englishVocabText.text(PHRASE)).toBe('Turn on {name}')
  })

  it('renders placeholders and leaves an unknown one visible', () => {
    expect(vocabTextFor('it').render(PHRASE, { name: 'Luce' })).toBe('Accendi Luce')
    expect(vocabTextFor('en').render(PHRASE, {})).toBe('Turn on {name}')
  })

  it('lists the text in every language, English first', () => {
    expect(vocabTextFor('it').all(PHRASE)).toEqual(['Turn on {name}', 'Accendi {name}'])
  })

  it('renderVocabPhrase keeps its contract on top of the reader', () => {
    expect(renderVocabPhrase(PHRASE, 'it', { name: 'Luce' })).toBe('Accendi Luce')
  })
})
