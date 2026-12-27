/**
 * Every camera whose recording is switched on, and whether it writes (planning#1667). Joined from
 * what this process already holds: the recording configs, the stall monitor that raises the
 * "recording stopped" notification, and the hour ledger's fold. No footage is scanned. Pure.
 */
import type { RecordingConfig, RecordingFleetCamera, RecordingFleetState } from '@dominevo/types'
import type { ArchiveDeviceUsage } from '../types.js'
import type { RecordingStanding } from './recording-stall-monitor.js'

const DAY_MS = 24 * 3_600_000

export interface RecordingFleetInput {
  readonly configs: ReadonlyMap<number, RecordingConfig>
  readonly standingOf: (deviceId: number) => RecordingStanding
  /** `null` = no ledger, or not loaded: what is held is then unknown, never zero. */
  readonly archive: ReadonlyMap<number, ArchiveDeviceUsage> | null
  readonly archiveComplete: boolean
  readonly bytesSince: (sinceMs: number) => number | null
  readonly nowMs: number
}

export function recordingFleetState(input: RecordingFleetInput): RecordingFleetState {
  const { archive, archiveComplete, nowMs } = input
  const cameras = [...input.configs].flatMap(([deviceId, config]): RecordingFleetCamera[] => {
    if (!config.enabled) return []
    const { state, lastSegmentAt } = input.standingOf(deviceId)
    const held = archive?.get(deviceId)
    return [
      {
        deviceId,
        state,
        stoppedSince: state === 'stopped' ? (lastSegmentAt ?? held?.newestMs ?? null) : null,
        oldestMs: held?.oldestMs ?? null,
      },
    ]
  })
  return { cameras, archiveComplete, lastDayBytes: lastDayBytesOf(input, nowMs - DAY_MS) }
}

/** The rate of the last day; `null` when the archive is not whole or does not reach a day back. */
function lastDayBytesOf(input: RecordingFleetInput, sinceMs: number): number | null {
  if (input.archive === null || !input.archiveComplete) return null
  const reachesBack = [...input.archive.values()].some(
    ({ oldestMs }) => oldestMs !== null && oldestMs <= sinceMs,
  )
  return reachesBack ? input.bytesSince(sinceMs) : null
}
