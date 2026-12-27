/**
 * What the alarm table says about a LOCK and what its interval writes (D1296):
 * only what the hub answered is claimed, and the write goes through the page's
 * one-at-a-time gate like the switches.
 */
import { describe, expect, it } from 'vitest'
import type { NcAlarmSettings } from '@dominevo/types'
import {
  type AlarmRelockWrite,
  alarmLockFacts,
  alarmTableOutcome,
  alarmTablePatch,
  beginAlarmRelock,
  relockChoices,
} from '../alarm-lock-row'
import type { AlarmSensorRow } from '../alarm-sensor-table-model'
import type { NcAlarmLiveView } from '../notification-alarm.helpers'

const SETTINGS: NcAlarmSettings = {
  exitDelaySec: 30,
  entryDelaySec: 20,
  triggeredDurationSec: 0,
  announceTargets: [],
  nonBlocking: [],
  blocking: [],
  secureOnArmOff: [],
  relockEvery: [
    { mode: 'night', locks: [{ deviceId: 1, minutes: 30 }] },
    { mode: 'away', locks: [{ deviceId: 2, minutes: 60 }] },
  ],
  modeDelays: [],
}
const { relockEvery: _relockEvery, ...OLDER_SETTINGS } = SETTINGS

const LOCKS: NonNullable<NcAlarmLiveView['locks']> = [
  { deviceId: 1, lastFailure: { reason: 'jammed', at: 1000 } },
  { deviceId: 2, lastFailure: null },
]

const lockRow = (id: number, over: Partial<AlarmSensorRow> = {}): AlarmSensorRow => ({
  device: { id, name: `Lock ${String(id)}`, type: 'lock' },
  removed: false,
  cell: { kind: 'closed', word: 'locked', offline: false },
  coverage: { kind: 'arm-checked' },
  controllable: true,
  blocks: false,
  secureOnArm: true,
  listedUncovered: false,
  ...over,
})
const factsOf = (row: AlarmSensorRow, settings: NcAlarmSettings = SETTINGS, locks = LOCKS) =>
  alarmLockFacts([row], 'night', settings, locks).get(row.device.id)

describe('alarmLockFacts', () => {
  it('names the interval of THIS mode; a lock without one reads never', () => {
    expect(factsOf(lockRow(1))?.relock).toEqual({ minutes: 30 })
    // Lock 2 has an interval in another mode only.
    expect(factsOf(lockRow(2))?.relock).toEqual({ minutes: null })
  })

  it('only a lock has facts: a shutter and a window have none', () => {
    const shutter = lockRow(1, { device: { id: 1, name: 'Shutter', type: 'cover' } })
    expect(alarmLockFacts([shutter], 'night', SETTINGS, LOCKS).size).toBe(0)
  })

  it('no interval on a lock the mode does not secure, does not cover, or that was removed', () => {
    expect(factsOf(lockRow(1, { secureOnArm: false }))?.relock).toBeNull()
    expect(factsOf(lockRow(1, { listedUncovered: true }))?.relock).toBeNull()
    expect(factsOf(lockRow(1, { removed: true }))).toBeUndefined()
  })

  it('a hub that does not send the intervals gets no control, and is not said to relock', () => {
    const facts = factsOf(lockRow(1), OLDER_SETTINGS)
    expect(facts?.relock).toBeNull()
    expect(facts?.kept).toBe(false)
    expect(factsOf(lockRow(1))?.kept).toBe(true)
  })

  it('failure: the last one, none, and NOT KNOWN are three answers (D315)', () => {
    expect(factsOf(lockRow(1))?.failure).toEqual({ reason: 'jammed', at: 1000 })
    expect(factsOf(lockRow(2))?.failure).toBeNull()
    expect(factsOf(lockRow(3))?.failure).toBeUndefined()
    expect(
      alarmLockFacts([lockRow(1)], 'night', SETTINGS, undefined).get(1)?.failure,
    ).toBeUndefined()
  })
})

describe('relockChoices', () => {
  it('offers never and the five intervals, all inside what the hub accepts', () => {
    expect(relockChoices(null)).toEqual([null, 15, 30, 60, 120, 240])
    expect(relockChoices(30)).toEqual([null, 15, 30, 60, 120, 240])
  })
  it('a stored value set elsewhere stays a choice, in order — never shown as another one', () => {
    expect(relockChoices(45)).toEqual([null, 15, 30, 45, 60, 120, 240])
    expect(relockChoices(1440)).toEqual([null, 15, 30, 60, 120, 240, 1440])
  })
})

describe('the interval write', () => {
  const write: AlarmRelockWrite = {
    kind: 'relock',
    mode: 'night',
    deviceId: 2,
    name: 'Lock 2',
    minutes: 60,
  }

  it('is refused, naming the first, while any write is in flight', () => {
    expect(beginAlarmRelock(null, 'night', lockRow(2), 60)).toEqual({ kind: 'start', write })
    expect(beginAlarmRelock(write, 'night', lockRow(1), 15)).toEqual({
      kind: 'refused',
      inFlight: write,
    })
  })

  it('sends one edit for one lock; never is null', () => {
    expect(alarmTablePatch(write)).toEqual({
      relockEveryEdit: { mode: 'night', deviceId: 2, minutes: 60 },
    })
    expect(alarmTablePatch({ ...write, minutes: null })).toEqual({
      relockEveryEdit: { mode: 'night', deviceId: 2, minutes: null },
    })
  })

  it('a switch write keeps its own patch', () => {
    expect(
      alarmTablePatch({
        kind: 'secureOnArm',
        mode: 'night',
        deviceId: 2,
        name: 'Lock 2',
        nextValue: false,
        controllable: true,
      }),
    ).toEqual({ secureOnArmEdit: { mode: 'night', deviceId: 2, secureOnArm: false } })
  })

  it('landed only when the answer holds it', () => {
    expect(alarmTableOutcome(write, SETTINGS)).toEqual({ kind: 'not-landed' })
    expect(
      alarmTableOutcome(write, {
        ...SETTINGS,
        relockEvery: [{ mode: 'night', locks: [{ deviceId: 2, minutes: 60 }] }],
      }),
    ).toEqual({ kind: 'landed' })
  })
})
