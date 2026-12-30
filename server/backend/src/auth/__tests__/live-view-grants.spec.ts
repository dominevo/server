/**
 * The allow list of the live-view grants (D1336): what it does not hold is refused.
 *
 * Disarm: forget the tombstone -> "never allowed again"; drop the expiry check in `holds` ->
 * "stops at its end of life"; let a full list evict -> "refuses when full"; drop the closer run
 * in `end` -> "closes what was opened under it".
 */
import { describe, expect, it, vi } from 'vitest'
import { LIVE_VIEW_GRANTS_MAX, LiveViewGrants } from '../live-view-grants.js'

const T0 = 1_800_000_000_000

function world() {
  const clock = { now: T0 }
  return { clock, grants: new LiveViewGrants({ now: () => clock.now }) }
}

describe('LiveViewGrants', () => {
  it('holds only what was allowed, and stops at its end of life', () => {
    const { clock, grants } = world()
    expect(grants.holds('a')).toBe(false)
    expect(grants.allow('a', T0 + 1000, 7)).toBe(true)
    expect(grants.holds('a')).toBe(true)
    clock.now = T0 + 1000
    expect(grants.holds('a')).toBe(false)
  })

  it('a later mint moves the end of life, never back', () => {
    const { clock, grants } = world()
    grants.allow('a', T0 + 5000, 7)
    grants.allow('a', T0 + 2000, 7)
    clock.now = T0 + 4000
    expect(grants.holds('a')).toBe(true)
  })

  it('an ended ref is never allowed again while a token of it may live, ended early or not', () => {
    const { clock, grants } = world()
    grants.allow('a', T0 + 60_000, 7)
    grants.end(['a', 'not-yet-registered'])
    expect(grants.holds('a')).toBe(false)
    expect(grants.allow('a', T0 + 60_000, 7)).toBe(false)
    expect(grants.allow('not-yet-registered', T0 + 60_000, 7)).toBe(false)
    clock.now = T0 + 11 * 60_000
    expect(grants.allow('a', clock.now + 1000, 7)).toBe(true)
  })

  it('closes what was opened under it, at once, and what is opened after the end', async () => {
    const { grants } = world()
    grants.allow('a', T0 + 60_000, 7)
    const closed = vi.fn()
    const kept = vi.fn()
    grants.hold('a', 'one', closed)
    const drop = grants.hold('a', 'two', kept)
    drop()
    grants.end(['a'])
    expect(closed).toHaveBeenCalledOnce()
    expect(kept).not.toHaveBeenCalled()
    const late = vi.fn()
    grants.hold('a', 'three', late)
    expect(late).toHaveBeenCalledOnce()
  })

  it('ends every grant of one phone, and every grant', () => {
    const { grants } = world()
    grants.allow('a', T0 + 60_000, 7)
    grants.allow('b', T0 + 60_000, 8)
    grants.allow('c', T0 + 60_000, 9)
    expect(grants.endHeldBy(7)).toBe(1)
    expect([grants.holds('a'), grants.holds('b')]).toEqual([false, true])
    expect(grants.endAll()).toBe(2)
    expect(grants.holds('c')).toBe(false)
  })

  it('refuses when full rather than drop a live grant, and takes one again once some expired', () => {
    const { clock, grants } = world()
    for (let i = 0; i < LIVE_VIEW_GRANTS_MAX; i += 1) grants.allow(`r${String(i)}`, T0 + 1000)
    expect(grants.allow('one-more', T0 + 1000)).toBe(false)
    expect(grants.holds('r0')).toBe(true)
    clock.now = T0 + 2000
    expect(grants.allow('one-more', clock.now + 1000)).toBe(true)
  })
})
