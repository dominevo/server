import { describe, expect, it } from 'vitest'
import { placeholderLines } from '../check-no-placeholder-reading'

describe('check-no-placeholder-reading', () => {
  it('finds a cold-start slice with a 0, on one line or more', () => {
    expect(placeholderLines('const COLD = { temperature: 0, lastFetchedAt: 0 }')).toEqual([1])
    expect(placeholderLines('x ?? {\n  value: 0,\n  lastFetchedAt: 0,\n}')).toEqual([2])
  })

  it('passes null, a real reading of 0, and a comment', () => {
    expect(placeholderLines('{ temperature: null, lastFetchedAt: 0 }')).toEqual([])
    expect(placeholderLines('{ value: 0, lastFetchedAt: now }')).toEqual([])
    expect(placeholderLines(' * a slice (`{ value: 0, lastFetchedAt: 0 }`)')).toEqual([])
  })
})
