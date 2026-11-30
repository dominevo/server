import { describe, expect, it } from 'vitest'
import { CapVocabKeyError, bilingualLeaves } from '../i18n/lib/cap-vocab-keys.ts'
import { phraseVocabulary } from '../lib/cap-vocabulary-catalog.ts'

const ENTRY = {
  noun: 'Switch',
  actions: [
    {
      id: 'switch.on',
      label: 'Turn on',
      phrase: 'Turn on {device}',
      openArgs: [{ key: 'level', label: 'Level', offer: { kind: 'number', quantity: 'level' } }],
    },
  ],
  overrides: { byRole: { siren: { noun: 'Siren' } } },
}

describe('the cap vocabulary key grammar', () => {
  it('names a leaf by its path, an array element by its identity field', () => {
    const { english } = phraseVocabulary([{ cap: 'switch', order: null, entry: ENTRY }])
    expect(english).toEqual({
      'switch.noun': 'Switch',
      'switch.actions.switch.on.label': 'Turn on',
      'switch.actions.switch.on.phrase': 'Turn on {device}',
      'switch.actions.switch.on.openArgs.level.label': 'Level',
      'switch.overrides.byRole.siren.noun': 'Siren',
    })
  })

  it('does not take the quantity KIND under an offer for a text', () => {
    const { entries } = phraseVocabulary([{ cap: 'switch', order: null, entry: ENTRY }])
    expect(JSON.stringify(entries)).toContain('"quantity":"level"')
  })

  it('refuses two elements with one name and an unnamed element holding text', () => {
    const twice = {
      actions: [
        { id: 'a', label: 'A' },
        { id: 'a', label: 'B' },
      ],
    }
    expect(() => phraseVocabulary([{ cap: 'x', order: null, entry: twice }])).toThrow(
      CapVocabKeyError,
    )
    const unnamed = { actions: [{ label: 'A' }] }
    expect(() => phraseVocabulary([{ cap: 'x', order: null, entry: unnamed }])).toThrow(
      CapVocabKeyError,
    )
  })

  it('reads the same keys off a bilingual entry, which is how the Italian moved', () => {
    const old = { noun: { en: 'Switch', it: 'Interruttore' } }
    expect(bilingualLeaves('switch', old)).toEqual([
      { key: 'switch.noun', en: 'Switch', it: 'Interruttore' },
    ])
  })
})
