import { describe, expect, it } from 'vitest'
import { compareGaps } from '../check-api-catalogue-descriptions.js'

describe('compareGaps', () => {
  const methods = [
    { path: 'a.described', description: 'Does a thing.' },
    { path: 'a.known', description: null },
    { path: 'a.fresh', description: '   ' },
  ]

  it('fails only on a gap the baseline does not pin', () => {
    const gaps = compareGaps(methods, ['a.known'])
    expect(gaps.all).toEqual(['a.fresh', 'a.known'])
    expect(gaps.added).toEqual(['a.fresh'])
  })

  it('passes when every gap is pinned, and lists the pins that were fixed as stale', () => {
    const gaps = compareGaps(methods, ['a.known', 'a.fresh', 'a.gone'])
    expect(gaps.added).toEqual([])
    expect(gaps.stale).toEqual(['a.gone'])
  })
})
