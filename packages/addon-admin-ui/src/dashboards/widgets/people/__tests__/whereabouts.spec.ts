import { describe, expect, it } from 'vitest'
import { personTile, phoneOf, trackerOf } from '../../../__fixtures__/demo-people'
import type { HomePlace } from '../../../data/people'
import { peopleOf } from '../../../data/people'
import { homeCount, seenOf, whereOf } from '../whereabouts'

const homeOf = (isKnown: boolean, ...names: string[]): HomePlace => ({ names, isKnown })
const HOME = homeOf(true, 'home')

describe('where somebody is', () => {
  it('a place with a name is not the home, though its tile says so', () => {
    const tile = personTile(1, 'Alba', { place: 'Office' })
    expect(tile.state).toBe('home')
    expect(whereOf(tile, HOME, true)).toEqual({ at: 'place', place: 'Office' })
    expect(whereOf(tile, homeOf(true, 'office'), true)).toEqual({ at: 'home' })
  })

  it('a state nobody knows is not the home either', () => {
    expect(whereOf(personTile(1, 'Alba', { place: 'unknown' }), HOME, false)).toEqual({
      at: 'unknown',
    })
    expect(whereOf(personTile(1, 'Alba', 'silent'), HOME, false)).toEqual({ at: 'unknown' })
  })

  it('a phone in none of the places is out only when the home is one of them', () => {
    const away = personTile(1, 'Alba', 'away')
    expect(whereOf(away, homeOf(false, 'home'), true)).toEqual({ at: 'unknown' })
    expect(whereOf(away, HOME, true)).toEqual({ at: 'away' })
  })

  it('a tracker that says it left is out, whatever is known of the home', () => {
    const away = personTile(1, 'Alba', 'away')
    expect(whereOf(away, homeOf(false), false)).toEqual({ at: 'away' })
  })

  it('a phone at a place called home is not at home when another place is, or the one chosen is gone', () => {
    const tile = personTile(1, 'Alba', 'home')
    expect(whereOf(tile, homeOf(true, 'Villa'), true)).toEqual({ at: 'place', place: 'Home' })
    expect(whereOf(tile, homeOf(false), true)).toEqual({ at: 'place', place: 'Home' })
    expect(whereOf(tile, homeOf(false), false)).toEqual({ at: 'home' })
  })
})

describe('whom a widget is of', () => {
  const HOUSE = [phoneOf(1, 'u1'), phoneOf(2, 'u1'), phoneOf(3, 'u2'), trackerOf(4)]

  it('the phones, those of one owner as one person', () => {
    expect(peopleOf(HOUSE, []).map(({ deviceIds }) => deviceIds)).toEqual([[1, 2], [3]])
  })

  it('the trackers where there is no phone, and only the chosen ones when some are', () => {
    expect(peopleOf([trackerOf(4), trackerOf(5)], [])).toHaveLength(2)
    expect(peopleOf(HOUSE, [4]).map(({ saysSince }) => saysSince)).toEqual([4])
  })

  it('never a device that is switched off', () => {
    expect(peopleOf([{ ...phoneOf(1), disabled: true }], [])).toEqual([])
  })

  it('never a hidden device, unless it is chosen by name', () => {
    const hidden = { ...phoneOf(1, 'u1'), hidden: true }
    expect(peopleOf([hidden, phoneOf(3, 'u2')], []).map(({ deviceIds }) => deviceIds)).toEqual([
      [3],
    ])
    expect(peopleOf([hidden, trackerOf(4)], []).map(({ deviceIds }) => deviceIds)).toEqual([[4]])
    expect(peopleOf([hidden], [1]).map(({ deviceIds }) => deviceIds)).toEqual([[1]])
  })

  it('of two phones the one that left says where the person is', () => {
    const tiles = [personTile(1, 'Tablet', 'home'), personTile(2, 'Phone', 'away')]
    const seen = seenOf(
      peopleOf(HOUSE.slice(0, 2), []),
      (id) => {
        const tile = tiles.find(({ authority }) => authority === id)
        return tile ? { status: 'ok', tile } : { status: 'gone' }
      },
      HOME,
    )
    expect(seen).toMatchObject({ status: 'ok', seen: [{ name: 'Phone', where: { at: 'away' } }] })
  })
})

describe('how many are at home', () => {
  const seenAt = (...where: Parameters<typeof homeCount>[0][number]['where'][]) =>
    where.map((one, i) => ({
      key: String(i),
      name: 'A',
      deviceId: i,
      saysSince: null,
      where: one,
    }))

  it('nobody only when all are known to be out', () => {
    expect(homeCount(seenAt({ at: 'away' }, { at: 'away' }), false)).toBe(0)
    expect(homeCount(seenAt({ at: 'away' }, { at: 'unknown' }), true)).toBeNull()
  })

  it('is not told while a place with a name may be the home', () => {
    const seen = seenAt({ at: 'away' }, { at: 'place', place: 'Villa' })
    expect(homeCount(seen, false)).toBeNull()
    expect(homeCount(seen, true)).toBe(0)
  })
})
