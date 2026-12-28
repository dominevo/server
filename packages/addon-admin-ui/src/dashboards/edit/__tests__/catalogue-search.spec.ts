import { describe, expect, it } from 'vitest'
import { textMatch } from '../CatalogueSearch'

describe('textMatch', () => {
  it('takes the words in any order over all the texts and forgives a mistake', () => {
    expect(textMatch('energy widget')('Widget', 'Energy of the day')).toBe(true)
    expect(textMatch('wether')('Weather')).toBe(true)
    expect(textMatch('energy camera')('Widget', 'Energy of the day')).toBe(false)
    expect(textMatch('')()).toBe(true)
  })
})
