/** Which cameras record and how much space is left, for an administrator (planning#1667). Pure. */
import type {
  RecordingFleetCamera,
  RecordingFleetState,
  RecordingSummary,
  RecordingSummaryCamera,
  RecordingSummaryCameraState,
} from '@dominevo/types'
import {
  bytesForClasses,
  fullestSpace,
  type LocationFacts,
  type StorageClassSpace,
} from './storage-space.js'
import { widgetText } from './widget-text.js'

const DAY_MS = 24 * 3_600_000
/** The storage classes that hold footage. */
const FOOTAGE_CLASSES: readonly string[] = ['recordings', 'recordingsLow']
/** The storage classes the widget shows, in its order. */
const SHOWN_CLASSES: readonly string[] = [...FOOTAGE_CLASSES, 'eventMedia']

export interface RecordingSummaryInput {
  readonly fleet: RecordingFleetState | null
  /** The cameras by id, disabled ones left out; `null` = the devices could not be read. */
  readonly names: ReadonlyMap<number, { readonly name: string }> | null
  readonly storage: {
    readonly locations: readonly LocationFacts[]
    readonly classes: readonly StorageClassSpace[]
  } | null
  readonly limit: number
  readonly now: number
}

type Ok = Extract<RecordingSummary, { status: 'ok' }>

export function recordingSummary(input: RecordingSummaryInput): Pick<Ok, 'cameras' | 'storage'> {
  return { cameras: camerasOf(input), storage: storageOf(input) }
}

const URGENCY: Readonly<Record<RecordingSummaryCameraState, number>> = {
  stopped: 0,
  unread: 1,
  recording: 2,
  waiting: 2,
}

function camerasOf({ fleet, names, limit, now }: RecordingSummaryInput): Ok['cameras'] {
  if (fleet === null || names === null) return { state: 'unread' }
  const rows = fleet.cameras.flatMap((camera): RecordingSummaryCamera[] => {
    const known = names.get(camera.deviceId)
    // Switched off, hidden or removed since: not a camera of this list.
    if (known === undefined) return []
    return [
      {
        deviceId: camera.deviceId,
        name: widgetText(known.name),
        state: camera.state,
        stoppedSince: camera.stoppedSince,
        daysKept: fleet.archiveComplete ? daysKeptOf(camera, now) : null,
      },
    ]
  })
  const count = (state: RecordingSummaryCameraState): number =>
    rows.filter((row) => row.state === state).length
  return {
    state: 'read',
    total: rows.length,
    recording: count('recording'),
    stopped: count('stopped'),
    waiting: count('waiting'),
    unread: count('unread'),
    rows: rows
      .toSorted(
        (a, b) =>
          URGENCY[a.state] - URGENCY[b.state] ||
          // One that nobody saw write is the longest stopped there is.
          (a.stoppedSince ?? 0) - (b.stoppedSince ?? 0) ||
          a.name.localeCompare(b.name) ||
          a.deviceId - b.deviceId,
      )
      .slice(0, limit),
  }
}

/** Asked of a whole archive only: there, no oldest footage is no footage. */
const daysKeptOf = ({ oldestMs }: RecordingFleetCamera, now: number): number =>
  oldestMs === null ? 0 : Math.max(0, Math.round(((now - oldestMs) / DAY_MS) * 10) / 10)

function storageOf({ storage, fleet }: RecordingSummaryInput): Ok['storage'] {
  if (storage === null) return { state: 'unread' }
  const shown = SHOWN_CLASSES.flatMap((id) => storage.classes.filter((one) => one.class === id))
  return {
    state: 'read',
    classes: shown.map(({ word: _word, disks: _disks, ...space }) => space),
    ...fullestSpace(shown),
    estimatedDays: estimatedDaysOf(
      bytesForClasses(storage.locations, FOOTAGE_CLASSES),
      fleet?.lastDayBytes ?? null,
    ),
  }
}

/** The days the space holds, at the rate of the last day. */
const estimatedDaysOf = (bytes: number | null, lastDayBytes: number | null): number | null =>
  bytes === null || lastDayBytes === null || lastDayBytes <= 0
    ? null
    : Math.round((bytes / lastDayBytes) * 10) / 10
