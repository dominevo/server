/** Which blocked calendars the app tells about: the one decision, pure (planning#1474). */
import { describe, expect, it } from 'vitest'
import { blockedNotice, blockedReasonOf } from '../calendar-blocked.js'
import { CALENDAR_PREFS_DEFAULTS, withHidden } from '../calendar-prefs.js'
import type { CalendarEntry } from '../calendar-types.js'

const entry = (
  id: string,
  name: string,
  readBlocked?: unknown,
  over: Partial<CalendarEntry> = {},
): CalendarEntry => {
  const base: CalendarEntry = {
    id,
    name,
    source: 'addon',
    enabled: true,
    writes: [],
    color: '#336699',
    defaultColor: '#336699',
    visible: true,
    ...over,
  }
  return readBlocked === undefined
    ? base
    : { ...base, ...Object.fromEntries([['readBlocked', readBlocked]]) }
}
const SIGN_IN = { reason: 'sign-in-required', detail: 'must not matter' }
const DOWN = { reason: 'unreachable' }

describe('blockedReasonOf', () => {
  it('is null for a calendar that can be read', () => {
    expect(blockedReasonOf(entry('a', 'Family'))).toBeNull()
  })
  it('reads each known reason as itself', () => {
    expect(blockedReasonOf(entry('a', 'Family', SIGN_IN))).toBe('sign-in-required')
    expect(blockedReasonOf(entry('a', 'Family', DOWN))).toBe('unreachable')
  })
  it('reads a reason it does not know, or none, as unreachable', () => {
    expect(blockedReasonOf(entry('a', 'Family', { reason: 'quota-exceeded' }))).toBe('unreachable')
    expect(blockedReasonOf(entry('a', 'Family', {}))).toBe('unreachable')
  })
  it('reads a null block as readable', () => {
    expect(blockedReasonOf(entry('a', 'Family', null))).toBeNull()
  })
})

describe('blockedNotice', () => {
  const prefs = CALENDAR_PREFS_DEFAULTS
  it('is null when nothing is blocked', () => {
    expect(blockedNotice([entry('a', 'Family'), entry('b', 'Work')], prefs)).toBeNull()
    expect(blockedNotice([], prefs)).toBeNull()
  })
  it('names the one blocked calendar', () => {
    expect(blockedNotice([entry('a', 'Family'), entry('b', 'Work', SIGN_IN)], prefs)).toEqual({
      reason: 'sign-in-required',
      names: ['Work'],
    })
  })
  it('counts several of one reason', () => {
    expect(blockedNotice([entry('a', 'Family', DOWN), entry('b', 'Work', DOWN)], prefs)).toEqual({
      reason: 'unreachable',
      names: ['Family', 'Work'],
    })
  })
  it('speaks of the sign-in ones when the reasons are mixed, and only of them', () => {
    const notice = blockedNotice(
      [entry('a', 'Family', DOWN), entry('b', 'Work', SIGN_IN), entry('c', 'Home', DOWN)],
      prefs,
    )
    expect(notice).toEqual({ reason: 'sign-in-required', names: ['Work'] })
  })
  it('ignores a calendar hidden on this device', () => {
    const hidden = withHidden(prefs, 'b', true)
    expect(blockedNotice([entry('a', 'Family'), entry('b', 'Work', SIGN_IN)], hidden)).toBeNull()
    expect(
      blockedNotice([entry('a', 'Family', DOWN), entry('b', 'Work', SIGN_IN)], hidden),
    ).toEqual({ reason: 'unreachable', names: ['Family'] })
  })
  it('ignores a calendar disabled or hidden on the hub', () => {
    expect(blockedNotice([entry('a', 'Family', SIGN_IN, { enabled: false })], prefs)).toBeNull()
    expect(blockedNotice([entry('a', 'Family', SIGN_IN, { visible: false })], prefs)).toBeNull()
  })
  it('treats an unknown reason as unreachable', () => {
    expect(blockedNotice([entry('a', 'Family', { reason: 'something-new' })], prefs)).toEqual({
      reason: 'unreachable',
      names: ['Family'],
    })
  })
})
