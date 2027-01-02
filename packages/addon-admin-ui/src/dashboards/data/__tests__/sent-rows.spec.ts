/** The rows marked as replaced: kept per hub, and only for as long as a device takes to say so. */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  expireSent,
  forgetSent,
  markSent,
  marksOf,
  nextExpiry,
  REPLACE_CONFIRM_MS,
  settleSent,
  UNCONFIRMED_KEPT_MS,
  unmarkSent,
} from '../sent-rows'

const KEY = 'consumables:9:filter'
const T0 = 1_000_000

beforeEach(() => forgetSent())

describe('the rows marked as replaced', () => {
  it('are of the hub they were marked on: the same device number on another hub is not marked', () => {
    markSent('https://one.test', KEY, T0)

    expect(marksOf('https://one.test').sent.has(KEY)).toBe(true)
    expect(marksOf('https://two.test').sent.has(KEY)).toBe(false)
    expect(marksOf('https://two.test').unconfirmed.size).toBe(0)
  })

  it('stay "sent" up to the bound, then are not confirmed', () => {
    markSent('hub', KEY, T0)

    expireSent(T0 + REPLACE_CONFIRM_MS - 1)
    expect(marksOf('hub').sent.has(KEY)).toBe(true)
    expect(nextExpiry('hub')).toBe(T0 + REPLACE_CONFIRM_MS)

    expireSent(T0 + REPLACE_CONFIRM_MS)
    expect(marksOf('hub').sent.has(KEY)).toBe(false)
    expect(marksOf('hub').unconfirmed.has(KEY)).toBe(true)
    expect(nextExpiry('hub')).toBeNull()
  })

  it('can be marked again after that, with a bound of its own', () => {
    markSent('hub', KEY, T0)
    expireSent(T0 + REPLACE_CONFIRM_MS)
    markSent('hub', KEY, T0 + REPLACE_CONFIRM_MS + 5)

    expect(marksOf('hub').sent.has(KEY)).toBe(true)
    expect(marksOf('hub').unconfirmed.has(KEY)).toBe(false)
    expect(nextExpiry('hub')).toBe(T0 + 2 * REPLACE_CONFIRM_MS + 5)
  })

  it('forget a row the hub stopped sending, sent or not confirmed, on that hub only', () => {
    markSent('hub', KEY, T0)
    markSent('hub', 'consumables:9:brush', T0)
    markSent('other', KEY, T0)
    expireSent(T0 + REPLACE_CONFIRM_MS)
    markSent('other', KEY, T0 + REPLACE_CONFIRM_MS)

    settleSent('hub', (key) => (key === KEY ? 'gone' : 'there'))

    expect(marksOf('hub').unconfirmed.has(KEY)).toBe(false)
    expect(marksOf('hub').unconfirmed.has('consumables:9:brush')).toBe(true)
    expect(marksOf('other').sent.has(KEY)).toBe(true)
  })

  it('keep a row nobody could read', () => {
    markSent('hub', KEY, T0)
    settleSent('hub', () => 'unknown')
    expect(marksOf('hub').sent.has(KEY)).toBe(true)
  })

  it('are as they were when the hub said no', () => {
    markSent('hub', KEY, T0)
    unmarkSent('hub', KEY)
    expect(marksOf('hub').sent.size).toBe(0)
    expect(marksOf('hub').unconfirmed.size).toBe(0)
  })

  it('do not say "not confirmed" for ever of a row nobody reads any more', () => {
    markSent('hub', KEY, T0)
    expireSent(T0 + REPLACE_CONFIRM_MS)
    expireSent(T0 + REPLACE_CONFIRM_MS + UNCONFIRMED_KEPT_MS)
    expect(marksOf('hub').unconfirmed.size).toBe(0)
  })

  it('answer with the same sets while nothing changed', () => {
    markSent('hub', KEY, T0)
    expect(marksOf('hub')).toBe(marksOf('hub'))
    expireSent(T0 + 1)
    const before = marksOf('hub')
    expireSent(T0 + 2)
    expect(marksOf('hub')).toBe(before)
  })
})
