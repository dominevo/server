import { describe, expect, it } from 'vitest'
import { buildIconLabels } from '../icon-labels.js'

describe('buildIconLabels', () => {
  it('names a key in English and Italian', () => {
    expect(buildIconLabels(['blinds', 'arrow-down'])).toEqual([
      { en: 'Blinds', it: 'Tapparella' },
      { en: 'Arrow down', it: 'Freccia giù' },
    ])
  })

  it('fails naming the word that has no Italian name', () => {
    expect(() => buildIconLabels(['arrow-zzyzx'])).toThrow(/zzyzx/)
  })
})
