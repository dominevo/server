/** Which cameras record (planning#1667): what the archive did not answer is never a number. */
import { RecordingConfigSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { recordingFleetState, type RecordingFleetInput } from '../fleet-state.js'

const HOUR = 3_600_000
const NOW = 1_000 * HOUR
const on = RecordingConfigSchema.parse({ enabled: true })
const off = RecordingConfigSchema.parse({ enabled: false })
const held = (oldestMs: number, newestMs: number) => ({
  bytes: 1,
  segments: 1,
  oldestMs,
  newestMs,
})

const fleet = (over: Partial<RecordingFleetInput> = {}) =>
  recordingFleetState({
    configs: new Map([
      [1, on],
      [2, off],
      [3, on],
    ]),
    standingOf: (deviceId) =>
      deviceId === 1
        ? { state: 'stopped', lastSegmentAt: null }
        : { state: 'recording', lastSegmentAt: 5 },
    archive: new Map([[1, held(NOW - 48 * HOUR, NOW - 2 * HOUR)]]),
    archiveComplete: true,
    bytesSince: (sinceMs) => (sinceMs === NOW - 24 * HOUR ? 500 : -1),
    nowMs: NOW,
    ...over,
  })

describe('recordingFleetState', () => {
  it('lists the cameras switched on; one stopped since before the start asks the archive', () => {
    expect(fleet()).toEqual({
      archiveComplete: true,
      lastDayBytes: 500,
      cameras: [
        {
          deviceId: 1,
          state: 'stopped',
          stoppedSince: NOW - 2 * HOUR,
          oldestMs: NOW - 48 * HOUR,
        },
        { deviceId: 3, state: 'recording', stoppedSince: null, oldestMs: null },
      ],
    })
  })

  it('makes up no rate from an archive that is missing, partial or younger than a day', () => {
    expect(fleet({ archive: null }).lastDayBytes).toBeNull()
    expect(fleet({ archiveComplete: false }).lastDayBytes).toBeNull()
    const young = new Map([[1, held(NOW - 23 * HOUR, NOW)]])
    expect(fleet({ archive: young }).lastDayBytes).toBeNull()
  })
})
