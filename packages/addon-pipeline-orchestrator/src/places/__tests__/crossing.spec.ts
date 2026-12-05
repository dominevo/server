import type { Place } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type LocationFix,
  type MembershipState,
  distanceMeters,
  dropVanishedPlaces,
  evaluateFix,
  presenceOf,
} from '../crossing.js'

const EMPTY: MembershipState = { placeIds: [], lastFixAt: null }
const METERS_PER_DEGREE_LAT = 111_195

function place(id: string, name: string, northM = 0, radiusM = 150): Place {
  return { id, name, latitude: 45 + northM / METERS_PER_DEGREE_LAT, longitude: 9, radiusM }
}

const HOME = place('home', 'Home')

/** A fix `northM` metres north of the origin, taken at `at`. */
function fixAt(northM: number, at: number, accuracy: number | null = 5): LocationFix {
  return {
    latitude: 45 + northM / METERS_PER_DEGREE_LAT,
    longitude: 9,
    accuracy,
    fixAt: at,
  }
}

describe('distanceMeters', () => {
  it('measures a north offset in metres', () => {
    const d = distanceMeters(45, 9, 45 + 100 / METERS_PER_DEGREE_LAT, 9)
    expect(d).toBeGreaterThan(99.5)
    expect(d).toBeLessThan(100.5)
  })
})

describe('evaluateFix', () => {
  it('enter at radius', () => {
    const out = evaluateFix(EMPTY, fixAt(149, 1000), [HOME])
    expect(out.entered).toEqual(['home'])
    expect(out.left).toEqual([])
    expect(out.next).toEqual({ placeIds: ['home'], lastFixAt: 1000 })
    expect(evaluateFix(EMPTY, fixAt(151, 1000), [HOME]).entered).toEqual([])
  })

  it('leave only beyond radius+max(25,accuracy)', () => {
    const inside: MembershipState = { placeIds: ['home'], lastFixAt: 1000 }
    // radius 150 + max(25, 5) = 175
    expect(evaluateFix(inside, fixAt(170, 2000, 5), [HOME]).left).toEqual([])
    expect(evaluateFix(inside, fixAt(180, 2000, 5), [HOME]).left).toEqual(['home'])
    // a poor accuracy widens the margin: 150 + 60 = 210
    expect(evaluateFix(inside, fixAt(200, 2000, 60), [HOME]).left).toEqual([])
    expect(evaluateFix(inside, fixAt(215, 2000, 60), [HOME]).left).toEqual(['home'])
  })

  it('jitter at edge emits once', () => {
    let state = EMPTY
    let entered = 0
    let left = 0
    // Wander ±10 m around the 150 m radius: only the first dip inside counts.
    const distances = [149, 160, 141, 165, 145, 170, 140, 160, 150, 165, 148]
    distances.forEach((d, i) => {
      const out = evaluateFix(state, fixAt(d, 1000 + i), [HOME])
      entered += out.entered.length
      left += out.left.length
      state = out.next
    })
    expect(entered).toBe(1)
    expect(left).toBe(0)
    expect(state.placeIds).toEqual(['home'])
  })

  it('accuracy above radius decides nothing', () => {
    const out = evaluateFix(EMPTY, fixAt(10, 1000, 200), [HOME])
    expect(out.entered).toEqual([])
    expect(out.next).toBe(EMPTY)
    const inside: MembershipState = { placeIds: ['home'], lastFixAt: 1000 }
    const far = evaluateFix(inside, fixAt(5000, 2000, 200), [HOME])
    expect(far.left).toEqual([])
    expect(far.next).toBe(inside)
  })

  it('older fixAt ignored', () => {
    const inside: MembershipState = { placeIds: ['home'], lastFixAt: 1000 }
    expect(evaluateFix(inside, fixAt(5000, 1000), [HOME]).left).toEqual([])
    expect(evaluateFix(inside, fixAt(5000, 900), [HOME]).next).toBe(inside)
    const outside: MembershipState = { placeIds: [], lastFixAt: 1000 }
    expect(evaluateFix(outside, fixAt(10, 999), [HOME]).entered).toEqual([])
  })

  it('null lat/lon decides nothing', () => {
    const inside: MembershipState = { placeIds: ['home'], lastFixAt: 1000 }
    const none: LocationFix = { latitude: null, longitude: null, accuracy: null, fixAt: 2000 }
    const out = evaluateFix(inside, none, [HOME])
    expect(out.left).toEqual([])
    expect(out.next).toBe(inside)
    const noTime: LocationFix = { ...fixAt(5000, 0), fixAt: null }
    expect(evaluateFix(inside, noTime, [HOME]).next).toBe(inside)
  })

  it('two overlapping places', () => {
    const near = place('near', 'Near', 100)
    const places = [HOME, near]
    const both = evaluateFix(EMPTY, fixAt(50, 1000), places)
    expect(both.entered).toEqual(['home', 'near'])
    // 230 m north of home is 130 m from near and 230 m from home (beyond 175): only home is left.
    const away = evaluateFix(both.next, fixAt(230, 2000), places)
    expect(away.left).toEqual(['home'])
    expect(away.next.placeIds).toEqual(['near'])
  })

  it('a place that no longer exists is left', () => {
    const inside: MembershipState = { placeIds: ['gone', 'home'], lastFixAt: 1000 }
    const out = evaluateFix(inside, fixAt(10, 2000), [HOME])
    expect(out.left).toEqual(['gone'])
    expect(out.next.placeIds).toEqual(['home'])
  })
})

describe('dropVanishedPlaces', () => {
  it('reports left for ids no place carries and keeps lastFixAt', () => {
    const state: MembershipState = { placeIds: ['home', 'gone'], lastFixAt: 1000 }
    const out = dropVanishedPlaces(state, [HOME])
    expect(out.left).toEqual(['gone'])
    expect(out.next).toEqual({ placeIds: ['home'], lastFixAt: 1000 })
    expect(dropVanishedPlaces(state, [HOME, place('gone', 'Gone')]).next).toBe(state)
  })
})

describe('presenceOf', () => {
  const near = place('near', 'Near', 100)
  it('is the place entered most recently, else not_home, null with no fix', () => {
    expect(presenceOf(EMPTY, [HOME])).toBeNull()
    expect(presenceOf({ placeIds: [], lastFixAt: 5 }, [HOME])).toBe('not_home')
    expect(presenceOf({ placeIds: ['home', 'near'], lastFixAt: 5 }, [HOME, near])).toBe('Near')
    expect(presenceOf({ placeIds: ['near', 'home'], lastFixAt: 5 }, [HOME, near])).toBe('Home')
  })
})
