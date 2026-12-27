import { describe, expect, it } from 'vitest'
import {
  type NcAlarmModeRelocks,
  type NcAlarmSettings,
  NcAlarmSettingsPatchSchema,
} from '../../capabilities/notification-rules.cap.js'
import { cloneAlarmSettings, ncAlarmSystemDefaultSettings } from '../alarm-profiles.js'
import { alarmRelockMinutes, applyRelockEveryEdit } from '../alarm-relock.js'
import { alarmPatchLanded } from '../alarm-settings.js'

const LISTS: readonly NcAlarmModeRelocks[] = [
  { mode: 'away', locks: [{ deviceId: 7, minutes: 60 }] },
  { mode: 'night', locks: [{ deviceId: 8, minutes: 30 }] },
]

const settingsWith = (relockEvery: NcAlarmModeRelocks[]): NcAlarmSettings => ({
  ...ncAlarmSystemDefaultSettings(),
  relockEvery,
})

describe('applyRelockEveryEdit', () => {
  it('sets a new lock, changes an existing one, and touches only its mode', () => {
    const added = applyRelockEveryEdit(LISTS, { mode: 'away', deviceId: 9, minutes: 15 })
    expect(added).toEqual({
      kind: 'applied',
      changed: true,
      lists: [
        {
          mode: 'away',
          locks: [
            { deviceId: 7, minutes: 60 },
            { deviceId: 9, minutes: 15 },
          ],
        },
        LISTS[1],
      ],
    })
    const changed = applyRelockEveryEdit(LISTS, { mode: 'away', deviceId: 7, minutes: 120 })
    expect(changed).toMatchObject({ changed: true })
    if (changed.kind !== 'applied') throw new Error('refused')
    expect(alarmRelockMinutes(changed.lists, 'away', 7)).toBe(120)
    expect(alarmRelockMinutes(changed.lists, 'night', 8)).toBe(30)
  })

  it('null turns it off and drops an emptied mode', () => {
    expect(applyRelockEveryEdit(LISTS, { mode: 'away', deviceId: 7, minutes: null })).toEqual({
      kind: 'applied',
      changed: true,
      lists: [LISTS[1]],
    })
  })

  it('answers changed: false for a no-op', () => {
    expect(applyRelockEveryEdit(LISTS, { mode: 'away', deviceId: 7, minutes: 60 })).toMatchObject({
      changed: false,
    })
    expect(
      applyRelockEveryEdit(LISTS, { mode: 'away', deviceId: 99, minutes: null }),
    ).toMatchObject({ changed: false })
  })

  it('refuses an add to a full list', () => {
    const full: NcAlarmModeRelocks[] = [
      {
        mode: 'away',
        locks: Array.from({ length: 200 }, (_, i) => ({ deviceId: i + 1, minutes: 60 })),
      },
    ]
    expect(applyRelockEveryEdit(full, { mode: 'away', deviceId: 999, minutes: 60 })).toMatchObject({
      kind: 'refused',
      reason: 'list-full',
    })
  })
})

describe('alarmRelockMinutes', () => {
  it('is null for a lock, or a mode, that has no interval', () => {
    expect(alarmRelockMinutes(LISTS, 'away', 8)).toBeNull()
    expect(alarmRelockMinutes(undefined, 'away', 7)).toBeNull()
  })
})

describe('the setting on the wire', () => {
  it('refuses an interval under the floor and a patch that sends lists and an edit', () => {
    const edit = { mode: 'away', deviceId: 7, minutes: 15 }
    expect(NcAlarmSettingsPatchSchema.safeParse({ relockEveryEdit: edit }).success).toBe(true)
    expect(
      NcAlarmSettingsPatchSchema.safeParse({ relockEveryEdit: { ...edit, minutes: 14 } }).success,
    ).toBe(false)
    expect(
      NcAlarmSettingsPatchSchema.safeParse({ relockEveryEdit: edit, relockEvery: [] }).success,
    ).toBe(false)
  })

  it('a profile snapshot carries the intervals as its own copy', () => {
    const source = settingsWith([{ mode: 'away', locks: [{ deviceId: 7, minutes: 60 }] }])
    const copy = cloneAlarmSettings(source)
    expect(copy.relockEvery).toEqual(source.relockEvery)
    expect(copy.relockEvery?.[0]?.locks).not.toBe(source.relockEvery?.[0]?.locks)
  })

  it('a host that dropped the key reads as not landed', () => {
    const patch = { relockEveryEdit: { mode: 'away' as const, deviceId: 7, minutes: 60 } }
    const stripped = ncAlarmSystemDefaultSettings()
    expect(alarmPatchLanded(patch, stripped)).toBe(false)
    const landed = settingsWith([{ mode: 'away', locks: [{ deviceId: 7, minutes: 60 }] }])
    expect(alarmPatchLanded(patch, landed)).toBe(true)
    expect(alarmPatchLanded({ relockEvery: landed.relockEvery }, stripped)).toBe(false)
    expect(alarmPatchLanded({ relockEvery: landed.relockEvery }, landed)).toBe(true)
  })
})
