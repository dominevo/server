/** A device that does not answer (D1311): who counts as one, and what is still told about it. */
import { describe, expect, it } from 'vitest'
import { alarmLockReadingFrom } from '../alarm-lock-reading.js'
import {
  alarmOpeningFrom,
  alarmOpeningFromSensorEvent,
  classifyCoveredOpening,
} from '../alarm-openings.js'
import { alarmSensorStateOf } from '../alarm-sensors.js'

const LOCKED_AT = 1_800_000_000_000
const LOCKED = { state: 'locked', lastChangedAt: LOCKED_AT }
const OFFLINE = { online: false, lastChangedAt: LOCKED_AT + 60_000 }

/** What the hub keeps after a restart over a stored offline, until the device itself speaks. */
const PRESUMED = { online: true, lastChangedAt: LOCKED_AT + 60_000, presumed: true }

const verdict = (runtime: Readonly<Record<string, unknown>>): unknown =>
  classifyCoveredOpening(alarmOpeningFrom(runtime))

describe('a covered device that does not answer', () => {
  it.each([
    ['known offline', OFFLINE],
    ['not heard since the start, last known online', { ...OFFLINE, online: true, unknown: true }],
    ['not heard since the start, last known offline', { ...OFFLINE, unknown: true }],
    ['last known offline, and only its integration answered since', PRESUMED],
  ])('%s: neither secure nor open, with its last state and time', (_name, status) => {
    expect(verdict({ 'lock-control': LOCKED, 'device-status': status })).toEqual({
      kind: 'unknown',
      why: 'not-answering',
      cap: 'lock-control',
      state: 'locked',
      lastSeenAt: LOCKED_AT,
    })
  })

  it('counts from the first second: no hold-off for an outage that has just begun', () => {
    const status = { online: false, lastChangedAt: Date.now() }
    expect(verdict({ contact: { entryOpen: true }, 'device-status': status })).toMatchObject({
      why: 'not-answering',
      state: 'open',
    })
  })

  it('the time is the last one it was heard, never the moment it went away', () => {
    const heard = LOCKED_AT + 30_000
    const status = { ...OFFLINE, lastSeenAt: heard }
    expect(verdict({ 'lock-control': LOCKED, 'device-status': status })).toMatchObject({
      lastSeenAt: heard,
    })
  })

  it.each([0, 1, undefined])('a change time of %s is no time', (lastChangedAt) => {
    const contact = { entryOpen: false, lastChangedAt }
    expect(verdict({ contact, 'device-status': OFFLINE })).toMatchObject({
      why: 'not-answering',
      lastSeenAt: null,
    })
  })

  it('one whose state was never read has no state to tell', () => {
    const contact = { entryOpen: false, lastChangedAt: 0 }
    expect(verdict({ contact, 'device-status': OFFLINE })).toMatchObject({ state: null })
  })
})

describe('what answers', () => {
  const contact = { entryOpen: false, lastChangedAt: LOCKED_AT }

  it.each([
    ['a provider that never says', undefined],
    ['a slice nobody can read', { online: 'yes' }],
    ['one that is online', { online: true, lastChangedAt: 5 }],
    [
      'a battery contact asleep for days, online',
      { online: true, lastChangedAt: 5, lastSeenAt: LOCKED_AT - 3 * 86_400_000 },
    ],
    [
      'one heard from after the restart: the hub drops the presumption then',
      { online: true, lastChangedAt: 5, lastSeenAt: LOCKED_AT },
    ],
  ])('%s', (_name, status) => {
    expect(verdict({ contact, 'device-status': status })).toEqual({ kind: 'skip' })
  })

  it('a camera that is offline is still not an opening', () => {
    expect(verdict({ 'device-status': OFFLINE })).toEqual({ kind: 'skip' })
  })

  it('an event the device sent is its own answer', () => {
    expect(alarmOpeningFromSensorEvent('contact', { entryOpen: true })).toEqual({
      kind: 'reading',
      reading: 'open',
      state: 'open',
      cap: 'contact',
    })
  })
})

describe('the same device elsewhere', () => {
  it('the sensor table keeps its last state beside "offline"', () => {
    const opening = alarmOpeningFrom({ 'lock-control': LOCKED, 'device-status': OFFLINE })
    expect(alarmSensorStateOf(7, opening, false)).toMatchObject({
      reading: 'closed',
      state: 'locked',
      unknownWhy: null,
      online: false,
    })
  })

  it('the lock keeper is told that the lock is silent, and only then', () => {
    const runtime = { 'lock-control': { ...LOCKED, state: 'unlocked' } }
    expect(alarmLockReadingFrom({ ...runtime, 'device-status': OFFLINE })).toMatchObject({
      state: 'unlocked',
      silent: true,
    })
    expect(alarmLockReadingFrom({ ...runtime, 'device-status': PRESUMED })).toMatchObject({
      silent: true,
    })
    expect(alarmLockReadingFrom(runtime)).not.toHaveProperty('silent')
  })
})
