import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearVocabCatalogs, installVocabCatalog } from '../../../../test-setup/vocab-catalog'
import {
  vocabularyCapTitle,
  vocabularyFieldLabel,
  vocabularyValueLabel,
} from '../vocabulary-field-label'

describe('vocabularyFieldLabel', () => {
  beforeEach(() => {
    installVocabCatalog('it')
  })
  afterEach(clearVocabCatalogs)

  it('uses the vocabulary noun and appends a declared unit', () => {
    expect(vocabularyCapTitle('temperature-sensor', 'en')).toBe('Temperature')
    expect(vocabularyCapTitle('temperature-sensor', 'it')).toBe('Temperatura')
    expect(vocabularyCapTitle('binary', 'en')).toBe('Binary sensor')
    expect(vocabularyFieldLabel('temperature-sensor', 'temperature', 'en')).toBe('Temperature (°C)')
    expect(vocabularyFieldLabel('binary', 'on', 'en')).toBe('On')
    expect(vocabularyFieldLabel('binary', 'on', 'it')).toBe('Acceso')
    expect(vocabularyFieldLabel('binary', 'lastChangedAt', 'en')).toBe('Last change')
    expect(vocabularyFieldLabel('temperature-sensor', 'lastFetchedAt', 'it')).toBe(
      'Ultimo aggiornamento',
    )
  })
})

describe('vocabularyValueLabel', () => {
  beforeEach(() => {
    installVocabCatalog('it')
  })
  afterEach(clearVocabCatalogs)

  it('names a declared state value in the language of the page', () => {
    expect(vocabularyValueLabel('lock-control', 'state', 'unlocked', 'it')).toBe('Sbloccata')
    expect(vocabularyValueLabel('lock-control', 'state', 'unlocked', 'en')).toBe('Unlocked')
  })

  it('keeps a value nothing names as it is', () => {
    expect(vocabularyValueLabel('lock-control', 'state', 'E-42', 'it')).toBe('E-42')
    expect(vocabularyValueLabel('lock-control', 'nothing', 'unlocked', 'it')).toBe('unlocked')
    expect(vocabularyValueLabel('no-such-cap', 'state', 'unlocked', 'it')).toBe('unlocked')
  })
})
