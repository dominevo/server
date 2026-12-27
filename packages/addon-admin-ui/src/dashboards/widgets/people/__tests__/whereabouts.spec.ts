import { describe, expect, it } from 'vitest'
import { personTile, phoneOf, trackerOf } from '../../../__fixtures__/demo-people'
import { peopleOf } from '../../../data/people'
import { homeCount, seenOf, whereOf } from '../whereabouts'

describe('where somebody is', () => {
  it('a place with a name is not the home, though its tile says so', () => {
    const tile = personTile(1, 'Alba', { place: 'Office' })
    expect(tile.state).toBe('home')
    expect(whereOf(tile, ['home'])).toEqual({ at: 'place', place: 'Office' })
    expect(whereOf(tile, ['office'])).toEqual({ at: 'home', named: true })
  })

  it('a state nobody knows is not the home either', () => {
    expect(whereOf(personTile(1, 'Alba', { place: 'unknown' }), ['home'])).toEqual({
      at: 'unknown',
    })
    expect(whereOf(personTile(1, 'Alba', 'silent'), ['home'])).toEqual({ at: 'unknown' })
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

  it('of two phones the one that left says where the person is', () => {
    const tiles = [personTile(1, 'Tablet', 'home'), personTile(2, 'Phone', 'away')]
    const seen = seenOf(
      peopleOf(HOUSE.slice(0, 2), []),
      (id) => {
        const tile = tiles.find(({ authority }) => authority === id)
        return tile ? { status: 'ok', tile } : { status: 'gone' }
      },
      ['home'],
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
