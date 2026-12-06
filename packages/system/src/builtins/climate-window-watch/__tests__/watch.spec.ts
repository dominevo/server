import { describe, expect, it } from 'vitest'
import { ClimateWindowWatch, type WatchInput } from '../watch.js'

const MIN = 60_000
const T0 = 1_000_000

function input(over: Partial<WatchInput> & { now: number }): WatchInput {
  return {
    climateId: 1,
    mode: 'heat',
    contacts: new Map([[10, true]]),
    minutes: 45,
    ...over,
  }
}
const closed = new Map<number, boolean | null>([[10, false]])
const open = new Map<number, boolean | null>([[10, true]])

describe('ClimateWindowWatch', () => {
  it('fires once after 45 min open while heating', () => {
    const w = new ClimateWindowWatch()
    expect(w.observe(input({ now: T0 }))).toEqual({
      kind: 'holding',
      since: T0,
    })
    expect(w.observe(input({ now: T0 + 44 * MIN })).kind).toBe('holding')
    expect(w.observe(input({ now: T0 + 45 * MIN }))).toEqual({
      kind: 'fire',
      openContactIds: [10],
      since: T0,
    })
    expect(w.observe(input({ now: T0 + 90 * MIN })).kind).toBe('holding')
  })

  it('does not fire when the contact closes at 44 min', () => {
    const w = new ClimateWindowWatch()
    w.observe(input({ now: T0 }))
    expect(w.observe(input({ now: T0 + 44 * MIN, contacts: closed })).kind).toBe('idle')
    expect(w.observe(input({ now: T0 + 46 * MIN, contacts: closed })).kind).toBe('idle')
  })

  it('does not fire while mode is off', () => {
    const w = new ClimateWindowWatch()
    expect(w.observe(input({ now: T0, mode: 'off' })).kind).toBe('idle')
    expect(w.observe(input({ now: T0 + 60 * MIN, mode: 'off' })).kind).toBe('idle')
  })

  it('starts the hold when the climate turns on with a contact already open', () => {
    const w = new ClimateWindowWatch()
    w.observe(input({ now: T0, mode: 'off' }))
    const turnedOn = T0 + 30 * MIN
    expect(w.observe(input({ now: turnedOn }))).toEqual({
      kind: 'holding',
      since: turnedOn,
    })
    expect(w.observe(input({ now: turnedOn + 44 * MIN })).kind).toBe('holding')
    expect(w.observe(input({ now: turnedOn + 45 * MIN })).kind).toBe('fire')
  })

  it('keeps the hold while any linked contact is open', () => {
    const w = new ClimateWindowWatch()
    const both = new Map<number, boolean | null>([
      [10, true],
      [11, true],
    ])
    const oneLeft = new Map<number, boolean | null>([
      [10, false],
      [11, true],
    ])
    w.observe(input({ now: T0, contacts: both }))
    expect(w.observe(input({ now: T0 + 20 * MIN, contacts: oneLeft }))).toEqual({
      kind: 'holding',
      since: T0,
    })
    expect(w.observe(input({ now: T0 + 45 * MIN, contacts: oneLeft }))).toEqual({
      kind: 'fire',
      openContactIds: [11],
      since: T0,
    })
  })

  it('unknown contact (null) neither starts nor ends a hold', () => {
    const w = new ClimateWindowWatch()
    const unknown = new Map<number, boolean | null>([[10, null]])
    expect(w.observe(input({ now: T0, contacts: unknown })).kind).toBe('idle')
    w.observe(input({ now: T0 + MIN }))
    expect(w.observe(input({ now: T0 + 10 * MIN, contacts: unknown }))).toEqual({
      kind: 'holding',
      since: T0 + MIN,
    })
    expect(w.observe(input({ now: T0 + 46 * MIN })).kind).toBe('fire')
  })

  it('an unknown mode (null) keeps a running hold and does not start one', () => {
    const w = new ClimateWindowWatch()
    expect(w.observe(input({ now: T0, mode: null })).kind).toBe('idle')
    w.observe(input({ now: T0 + MIN }))
    expect(w.observe(input({ now: T0 + 5 * MIN, mode: null })).kind).toBe('holding')
  })

  it('resumes a hold after restart', () => {
    const w = new ClimateWindowWatch()
    w.restore(1, { since: T0, fired: false })
    expect(w.observe(input({ now: T0 + 45 * MIN })).kind).toBe('fire')
    const again = new ClimateWindowWatch()
    again.restore(1, { since: T0, fired: true })
    expect(again.observe(input({ now: T0 + 90 * MIN })).kind).toBe('holding')
  })

  it('fires again only after all contacts closed', () => {
    const w = new ClimateWindowWatch()
    w.observe(input({ now: T0 }))
    expect(w.observe(input({ now: T0 + 45 * MIN })).kind).toBe('fire')
    expect(w.observe(input({ now: T0 + 50 * MIN })).kind).toBe('holding')
    w.observe(input({ now: T0 + 51 * MIN, contacts: closed }))
    const reopened = T0 + 52 * MIN
    expect(w.observe(input({ now: reopened, contacts: open }))).toEqual({
      kind: 'holding',
      since: reopened,
    })
    expect(w.observe(input({ now: reopened + 45 * MIN })).kind).toBe('fire')
  })

  it('fires again after the mode went off and back on', () => {
    const w = new ClimateWindowWatch()
    w.observe(input({ now: T0 }))
    w.observe(input({ now: T0 + 45 * MIN }))
    w.observe(input({ now: T0 + 46 * MIN, mode: 'off' }))
    w.observe(input({ now: T0 + 47 * MIN }))
    expect(w.observe(input({ now: T0 + 92 * MIN })).kind).toBe('fire')
  })

  it('exposes the persisted state and the deadline of a pending hold', () => {
    const w = new ClimateWindowWatch()
    expect(w.stateOf(1)).toBeNull()
    w.observe(input({ now: T0 }))
    expect(w.stateOf(1)).toEqual({ since: T0, fired: false })
    w.observe(input({ now: T0 + 45 * MIN }))
    expect(w.stateOf(1)).toEqual({ since: T0, fired: true })
  })
})
