/**
 * alarm-reads — the pure decisions behind the Alarm page's reads and its one Save, kept out of the screen so a
 * spec can fail them.
 *
 *  - the wire rows of the household's openings and of the areas, parsed (a row that is not usable is dropped,
 *    a list that is not a list is a FAILURE, never "none" — D315);
 *  - the sensor states read in chunks, in sequence, one failed chunk failing the read;
 *  - the poll cadence of the sensors read (a hub that refused it BY NAME is not asked again);
 *  - what Save sends: the draft is changes laid over the hub's CURRENT answer, so a Save plans its patch from the
 *    config re-read at that moment, never from the cached one, and says when somebody else changed it meanwhile;
 *  - whether leaving asks first.
 */
import { NC_ALARM_SENSORS_MAX } from '@dominevo/types/client'
import type { NcAlarmConfig, NcAlarmSensors, NcAlarmSettings, NcAlarmSettingsPatch } from '@dominevo/types'
import { z } from 'zod'
import {
  alarmEditsEmpty,
  alarmSettingsChanged,
  alarmSettingsPatch,
  type AlarmSettingsEdits,
} from './alarm-settings-model.js'
import { alarmSensorReadChunks, alarmSensorsHubTooOld } from './alarm-sensor-table-model.js'
import type { PickerArea, PickerAreasRead } from './device-picker-model.js'

// ── The openings and the areas, off the wire ────────────────────────────────

const DeviceFactsSchema = z.object({
  id: z.number().int(),
  name: z.string().optional(),
  type: z.string().optional(),
  location: z.string().nullish(),
  areaId: z.string().nullish(),
})

/** What the sensor table needs to know about one opening besides its name. */
export interface AlarmDeviceFacts {
  readonly id: number
  readonly name: string
  readonly type: string | undefined
  readonly location: string | null
  readonly areaId: string | null
}

function nonEmpty(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/**
 * The rows of a `listAll` answer, or `null` when the answer is not a list at all (an unreadable fleet is not an
 * empty one). A row that is not a device is dropped.
 */
export function parseDeviceFacts(raw: unknown): readonly AlarmDeviceFacts[] | null {
  if (!Array.isArray(raw)) return null
  const out: AlarmDeviceFacts[] = []
  for (const row of raw) {
    const parsed = DeviceFactsSchema.safeParse(row)
    if (!parsed.success) continue
    const { id, name, type, location, areaId } = parsed.data
    out.push({
      id,
      name: nonEmpty(name) ?? `Device #${id}`,
      type: nonEmpty(type) ?? undefined,
      location: nonEmpty(location),
      areaId: nonEmpty(areaId),
    })
  }
  return out
}

/** The ids of a `listDeviceIdsByCaps` answer; `null` when it is not a list of whole numbers. */
export function parseDeviceIds(raw: unknown): readonly number[] | null {
  const parsed = z.array(z.number().int()).safeParse(raw)
  return parsed.success ? parsed.data : null
}

const AreaRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  parentId: z.string().nullish(),
})

/** The areas of a `listAreas` answer, dropping anything unusable; `null` when it is not a list. */
export function parseAreas(raw: unknown): readonly PickerArea[] | null {
  if (!Array.isArray(raw)) return null
  const out: PickerArea[] = []
  for (const row of raw) {
    const parsed = AreaRowSchema.safeParse(row)
    if (!parsed.success) continue
    const name = parsed.data.name.trim()
    if (name === '') continue
    const parent = parsed.data.parentId ?? ''
    out.push({ id: parsed.data.id, name, parentId: parent === '' ? null : parent })
  }
  return out
}

/** An answered area list with its two tree walks (the area and every descendant; the chain root first). */
export function answeredAreas(areas: readonly PickerArea[]): PickerAreasRead {
  const byId = new Map(areas.map((area) => [area.id, area]))
  return {
    state: 'answered',
    areas,
    includes: (areaId) => {
      if (!byId.has(areaId)) return new Set<string>()
      const out = new Set<string>([areaId])
      const queue = [areaId]
      while (queue.length > 0) {
        const current = queue.pop()
        for (const area of areas) {
          if (area.parentId === current && !out.has(area.id)) {
            out.add(area.id)
            queue.push(area.id)
          }
        }
      }
      return out
    },
    path: (areaId) => {
      const chain: PickerArea[] = []
      const seen = new Set<string>()
      let current = byId.get(areaId)
      while (current !== undefined && !seen.has(current.id)) {
        seen.add(current.id)
        chain.unshift(current)
        current = current.parentId === null ? undefined : byId.get(current.parentId)
      }
      return chain
    },
  }
}

// ── The sensors read ────────────────────────────────────────────────────────

/** How often the states are re-read: fast while the panel is moving. */
export const ALARM_SENSORS_ACTIVE_MS = 5_000
export const ALARM_SENSORS_IDLE_MS = 15_000

/** The poll interval of the sensors read; a hub that refused it BY NAME will not learn it by being asked again. */
export function alarmSensorsRefetchMs(active: boolean, error: string | null): number | false {
  if (error !== null && alarmSensorsHubTooOld(error)) return false
  return active ? ALARM_SENSORS_ACTIVE_MS : ALARM_SENSORS_IDLE_MS
}

/**
 * Read the states in chunks of at most `NC_ALARM_SENSORS_MAX` ids, IN SEQUENCE (one household is a handful of
 * calls; parallel chunks would multiply the hub's cross-process reads), and merge them. One failed chunk fails
 * the read: a half answer would show the other half as "not answered" (D315).
 */
export async function readAlarmSensorsChunked(
  ids: readonly number[],
  read: (chunk: readonly number[]) => Promise<NcAlarmSensors>,
  max: number = NC_ALARM_SENSORS_MAX,
): Promise<NcAlarmSensors> {
  const answers: NcAlarmSensors[] = []
  for (const chunk of alarmSensorReadChunks(ids, max)) answers.push(await read(chunk))
  return {
    sensors: answers.flatMap((a) => a.sensors),
    // The oldest chunk bounds how fresh the whole read is.
    readAt: answers.length === 0 ? 0 : Math.min(...answers.map((a) => a.readAt)),
  }
}

// ── Save ────────────────────────────────────────────────────────────────────

/** What a Save does once the hub's CURRENT config has been re-read. */
export type AlarmSavePlan =
  | { readonly kind: 'abandoned' }
  | { readonly kind: 'nothing-to-send'; readonly mergedElsewhere: boolean }
  | { readonly kind: 'send'; readonly patch: NcAlarmSettingsPatch; readonly mergedElsewhere: boolean }

export interface AlarmSaveInput {
  /** The settings as they were at the first edit; null before any edit. */
  readonly origin: NcAlarmSettings | null
  readonly edits: AlarmSettingsEdits
  /** The config the Save re-read just now, never the cached one. */
  readonly fresh: NcAlarmConfig
  /** The operator left (and discarded) or the page unmounted while the re-read ran. */
  readonly abandoned: boolean
}

/**
 * The draft is CHANGES, laid over the hub's latest answer: Save sends only the fields that still differ from
 * `fresh` (never reverting a list another admin changed meanwhile) and says when somebody did. A draft whose
 * page is gone is never sent.
 */
export function planAlarmSave({ origin, edits, fresh, abandoned }: AlarmSaveInput): AlarmSavePlan {
  if (abandoned) return { kind: 'abandoned' }
  const mergedElsewhere = origin !== null && alarmSettingsChanged(origin, fresh.settings)
  const patch = alarmSettingsPatch(fresh.settings, edits)
  return patch === null ? { kind: 'nothing-to-send', mergedElsewhere } : { kind: 'send', patch, mergedElsewhere }
}

/** The line "changed elsewhere" shows while editing: an edit exists and the stored settings moved under it. */
export function changedWhileEditing(
  origin: NcAlarmSettings | null,
  edits: AlarmSettingsEdits,
  latest: NcAlarmSettings,
): boolean {
  return origin !== null && !alarmEditsEmpty(edits) && alarmSettingsChanged(origin, latest)
}

/** Leaving asks first only over a real, unsent change. */
export function leaveNeedsConfirm(dirty: boolean): boolean {
  return dirty
}
