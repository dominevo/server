/** A provider that has no such method, told apart from a call that failed, by what the hub really says. */
import { describe, expect, it } from 'vitest'
import { isCapMethodAbsent } from '../cap-method-absent.js'

describe('isCapMethodAbsent', () => {
  it.each([
    ['the typed code', Object.assign(new Error('x'), { data: { code: 'NOT_IMPLEMENTED' } })],
    ['a hub that predates it', new Error('No procedure found on path "aiAssist.newer"')],
    [
      'an addon that predates it',
      new Error("child-cap-dispatch: method 'newer' not found on provider 'ai-assist'"),
    ],
    ['the same, on another node', new Error('Method "newer" not found on provider "ai-assist"')],
  ])('%s', (_name, error) => {
    expect(isCapMethodAbsent(error)).toBe(true)
  })

  it.each([
    ['a read that failed', new Error('the hub is busy')],
    [
      'a provider that is not there',
      new Error("child-cap-dispatch: no singleton provider for 'x'"),
    ],
    ['a thing that was not found', new Error('the account was not found on this hub')],
  ])('not %s', (_name, error) => {
    expect(isCapMethodAbsent(error)).toBe(false)
  })
})
