/**
 * alarm-reads — the Alarm page's Save plan, leave guard, sensors cadence and chunked read: the guards a mount
 * cannot pin cheaply.
 */
import { describe, expect, it } from 'vitest'
import type { NcAlarmConfig, NcAlarmSettings } from '@dominevo/types'
import { claimFlight } from '../alarm-panel-model.js'
import {
  alarmSensorsRefetchMs,
  changedWhileEditing,
  leaveNeedsConfirm,
  parseAreas,
  parseDeviceFacts,
  parseDeviceIds,
  planAlarmSave,
  readAlarmSensorsChunked,
} from '../alarm-reads.js'
import { EMPTY_ALARM_EDITS, typeDelay, commitDelay, type AlarmSettingsEdits } from '../alarm-settings-model.js'

const SETTINGS: NcAlarmSettings = {
  exitDelaySec: 30,
  entryDelaySec: 20,
  triggeredDurationSec: 0,
  announceTargets: [],
  modeDelays: [],
  nonBlocking: [],
  blocking: [],
  secureOnArmOff: [],
}

function fresh(settings: NcAlarmSettings): NcAlarmConfig {
  return { deviceId: 1, settings, coverage: [], live: undefined }
}

function exitEdit(raw: string): AlarmSettingsEdits {
  return commitDelay(typeDelay(EMPTY_ALARM_EDITS, 'exitDelaySec', raw), 'exitDelaySec')
}

describe('planAlarmSave', () => {
  it('never sends a draft whose page is gone', () => {
    const plan = planAlarmSave({ origin: SETTINGS, edits: exitEdit('45'), fresh: fresh(SETTINGS), abandoned: true })
    expect(plan.kind).toBe('abandoned')
  })

  it('sends only the fields that differ from the fresh answer', () => {
    const plan = planAlarmSave({ origin: SETTINGS, edits: exitEdit('45'), fresh: fresh(SETTINGS), abandoned: false })
    expect(plan).toEqual({ kind: 'send', patch: { exitDelaySec: 45 }, mergedElsewhere: false })
  })

  it('sends nothing when the hub already holds what the draft asks for', () => {
    const held = { ...SETTINGS, exitDelaySec: 45 }
    const plan = planAlarmSave({ origin: SETTINGS, edits: exitEdit('45'), fresh: fresh(held), abandoned: false })
    expect(plan.kind).toBe('nothing-to-send')
  })

  it('says another admin changed the edited fields meanwhile, and still lays the draft on top', () => {
    const moved = { ...SETTINGS, entryDelaySec: 40, exitDelaySec: 31 }
    const plan = planAlarmSave({ origin: SETTINGS, edits: exitEdit('45'), fresh: fresh(moved), abandoned: false })
    expect(plan).toEqual({ kind: 'send', patch: { exitDelaySec: 45 }, mergedElsewhere: true })
  })
})

describe('changedWhileEditing', () => {
  it('is false before any edit, and false when nothing is edited', () => {
    expect(changedWhileEditing(null, exitEdit('45'), { ...SETTINGS, exitDelaySec: 31 })).toBe(false)
    expect(changedWhileEditing(SETTINGS, EMPTY_ALARM_EDITS, { ...SETTINGS, exitDelaySec: 31 })).toBe(false)
  })

  it('is true when an edit exists and the stored settings moved under it', () => {
    expect(changedWhileEditing(SETTINGS, exitEdit('45'), { ...SETTINGS, exitDelaySec: 31 })).toBe(true)
  })
})

describe('leaveNeedsConfirm', () => {
  it('asks only over an unsent change', () => {
    expect(leaveNeedsConfirm(true)).toBe(true)
    expect(leaveNeedsConfirm(false)).toBe(false)
  })
})

describe('alarmSensorsRefetchMs', () => {
  it('polls fast while the panel moves, slowly at rest', () => {
    expect(alarmSensorsRefetchMs(true, null)).toBe(5_000)
    expect(alarmSensorsRefetchMs(false, null)).toBe(15_000)
  })

  it('does not ask again a hub that refused the read by name, but keeps asking after a transient failure', () => {
    expect(alarmSensorsRefetchMs(false, "method 'getAlarmSensors' not found on provider 'notification-rules'")).toBe(false)
    expect(alarmSensorsRefetchMs(false, 'socket hang up')).toBe(15_000)
  })
})

describe('readAlarmSensorsChunked', () => {
  const answer = (ids: readonly number[], readAt: number) => ({
    sensors: ids.map((deviceId) => ({
      deviceId,
      reading: 'closed' as const,
      state: 'closed',
      unknownWhy: null,
      online: true,
      controllable: false,
    })),
    readAt,
  })

  it('reads in sequence, merges, and is as old as its oldest chunk', async () => {
    const calls: (readonly number[])[] = []
    const out = await readAlarmSensorsChunked(
      [1, 2, 3, 4, 5],
      async (chunk) => {
        calls.push(chunk)
        return answer(chunk, 100 + chunk[0]!)
      },
      2,
    )
    expect(calls).toEqual([[1, 2], [3, 4], [5]])
    expect(out.sensors.map((s) => s.deviceId)).toEqual([1, 2, 3, 4, 5])
    expect(out.readAt).toBe(101)
  })

  it('fails the whole read when one chunk fails (a half answer is not an answer)', async () => {
    await expect(
      readAlarmSensorsChunked(
        [1, 2, 3],
        async (chunk) => {
          if (chunk[0] === 3) throw new Error('chunk failed')
          return answer(chunk, 1)
        },
        2,
      ),
    ).rejects.toThrow('chunk failed')
  })
})

describe('claimFlight', () => {
  it('lets one arm attempt in and drops the second until it is released', () => {
    const lock = { current: false }
    expect(claimFlight(lock)).toBe(true)
    expect(claimFlight(lock)).toBe(false)
    lock.current = false
    expect(claimFlight(lock)).toBe(true)
  })
})

describe('the wire parsers', () => {
  it('say null for an answer that is not a list (an unreadable fleet is not an empty one)', () => {
    expect(parseDeviceFacts({})).toBeNull()
    expect(parseDeviceIds('x')).toBeNull()
    expect(parseAreas(undefined)).toBeNull()
  })

  it('an id list with a non-id is unreadable; a facts row that is not a device is dropped', () => {
    expect(parseDeviceIds([1, 'x', 3])).toBeNull()
    expect(parseDeviceFacts([{ id: 1, name: 'Door' }, { nope: true }])?.map((d) => d.id)).toEqual([1])
  })
})
