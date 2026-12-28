import { describe, expect, it } from 'vitest'
import { type ClimbInput, climbTarget } from '../climb'
import { isQuietEnd, isStaleAnswer, Strikes } from '../fallback'
import { signOfLifeWithin } from '../live-session'

describe('the climb of "Automatic"', () => {
  const home: ClimbInput = {
    picture: { profiles: ['high', 'mid', 'low'], served: 'low' },
    surfacePx: 1179,
    mbps: 60,
  }
  it.each<[string, Partial<ClimbInput>, object]>([
    ['a fast link', {}, { to: 'high' }],
    ['a middling link', { mbps: 4 }, { to: 'mid' }],
    ['a slow link', { mbps: 1 }, { to: null, hold: 'link-slow' }],
    [
      'a link nobody could measure',
      { mbps: undefined },
      { to: null, hold: 'link-unknown', mbps: null },
    ],
    ['a tile', { surfacePx: 200 }, { to: null, hold: 'tile' }],
    ['a view without a size yet', { surfacePx: null }, { to: 'high' }],
    [
      'a camera without the best',
      { picture: { profiles: ['mid', 'low'], served: 'low' } },
      { to: 'mid' },
    ],
    [
      'a camera of one quality',
      { picture: { profiles: ['high'], served: 'high' } },
      { to: null, hold: 'nothing-better' },
    ],
    [
      'a camera with only the smallest',
      { picture: { profiles: ['low'], served: 'low' } },
      { to: null, hold: 'nothing-better' },
    ],
    [
      'a large picture over a slow link',
      { picture: { profiles: ['high', 'low'], served: 'high' }, mbps: 1 },
      { to: 'low' },
    ],
    [
      'a large picture in a tile, whatever the link',
      { picture: { profiles: ['high', 'low'], served: 'high' }, surfacePx: 200, mbps: undefined },
      { to: 'low', mbps: null },
    ],
    [
      'a large picture, a middling link and nothing between',
      { picture: { profiles: ['high', 'low'], served: 'high' }, mbps: 4 },
      { to: 'low' },
    ],
    [
      'a large picture over a link nobody could measure',
      { picture: { profiles: ['high', 'low'], served: 'high' }, mbps: undefined },
      { to: null, hold: 'link-unknown' },
    ],
    [
      'a slow link and a camera without the smallest',
      { picture: { profiles: ['high'], served: 'high' }, mbps: 1 },
      { to: null, hold: 'link-slow' },
    ],
  ])('%s', (_name, input, expected) => {
    expect(climbTarget({ ...home, ...input })).toMatchObject(expected)
  })
})

describe('what is borne, and what is not', () => {
  it('counts within a minute', () => {
    const strikes = new Strikes(3)
    expect([0, 1_000, 61_500].map((at) => strikes.strike(at))).toEqual([false, false, false])
    expect([62_000, 62_500].map((at) => strikes.strike(at))).toEqual(
      [true, true].map((_, i) => i > 0),
    )
  })
  it('does not take a new right, or used-up numbers, for a fault', () => {
    expect(isQuietEnd('access-changed') && isQuietEnd('ids-used-up')).toBe(true)
    expect(isQuietEnd('link') || isQuietEnd('hub-stopping') || isQuietEnd('peer-stalled')).toBe(
      false,
    )
  })
  it('doubts "not found" only from an old connection', () => {
    expect(isStaleAnswer('not-found', 31_000)).toBe(true)
    expect(isStaleAnswer('not-found', 1_000) || isStaleAnswer('scope', 31_000)).toBe(false)
  })
  it.each([
    [0, 300],
    [150, 300],
    [400, 800],
    [5_000, 1_500],
    [null, 1_500],
  ])('waits for a sign of life as the hub is far: %s ms away, %s ms', (roundTripMs, waitMs) => {
    expect(signOfLifeWithin(roundTripMs)).toBe(waitMs)
  })
})
