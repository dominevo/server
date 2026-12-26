import { describe, expect, it } from 'vitest'
import { cutText } from '../notification-block-pages.js'

describe('cutText', () => {
  it('ends after a whole word', () => {
    expect(cutText('front door left open', 12)).toBe('front door…')
  })

  it.each([
    ['a joined emoji', 'aaaa👩‍🚒bb', 8, 'aaaa…'],
    ['a flag', 'aaaa🇮🇹bb', 7, 'aaaa…'],
  ])('never cuts %s in two', (_, text, max, cut) => {
    expect(cutText(text, max)).toBe(cut)
  })
})
