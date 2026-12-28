import { describe, expect, it } from 'vitest'
import { limitOf, newWindow, termsAreWrong, termsOf, termsPatch } from '../ai-provider-terms.helpers'

const STORED = {
  usesYourData: true,
  quota: {
    freeOnly: true,
    windows: [
      {
        counts: 'requests' as const,
        period: 'day' as const,
        limit: 250,
        reset: { kind: 'fixed' as const, hour: 9, timeZone: 'Europe/Rome' },
        scope: 'sky-large',
      },
    ],
  },
}
const before = termsOf(STORED, 'UTC')

describe('the terms of an account', () => {
  it('sends nothing of what was not changed', () => {
    expect(termsPatch(before, before)).toEqual({})
    expect(termsPatch(before, { ...before, usesYourData: false })).toEqual({ usesYourData: false })
  })

  it('sends the quota whole when a part of it changed, and keeps the rest as it was', () => {
    expect(termsPatch(before, { ...before, freeOnly: false })).toEqual({
      usesYourData: true,
      quota: { ...STORED.quota, freeOnly: false },
    })
  })

  it('says whether the data is used as the screen shows it, when it was never said before', () => {
    const unset = termsOf({ usesYourData: false, quota: null }, 'UTC')
    expect(termsPatch(unset, { ...unset, freeOnly: true })).toEqual({
      usesYourData: false,
      quota: { freeOnly: true, windows: [] },
    })
  })

  it('says all of it again when the account may be another one', () => {
    expect(termsPatch(before, before, true)).toEqual(STORED)
  })

  it('clears it with null, never with an empty declaration', () => {
    expect(termsPatch(before, { ...before, freeOnly: false, windows: [] })).toEqual({
      usesYourData: true,
      quota: null,
    })
  })

  it('a minute is rolling, whatever was chosen for another period', () => {
    const [window] = before.windows
    if (window === undefined) throw new Error('the stored limit is missing')
    const patch = termsPatch(before, { ...before, windows: [{ ...window, period: 'minute' }] })
    expect(patch.quota?.windows[0]?.reset).toEqual({ kind: 'rolling' })
  })

  it('a limit that is not a number yet is neither saved nor dropped in silence', () => {
    const draft = { ...before, windows: [...before.windows, newWindow(9, 'UTC')] }
    expect(termsAreWrong(draft)).toBe(true)
    expect(termsPatch(before, draft)).toEqual({})
  })

  it.each([
    ['250', 250],
    ['0', null],
    ['-1', null],
    ['1.5', null],
    ['', null],
  ])('limit %s', (typed, value) => expect(limitOf(typed)).toBe(value))
})
