/**
 * alarm-api — the Alarm page's reads and writes over the addon's `nc.*` alarm actions (the same ones the
 * viewer's screen calls; every one is admin-only on the hub, so the page asks only once the role is a
 * CONFIRMED admin). Answers are parsed by the cap's own schemas; a malformed answer is an error, never a silent
 * empty. A read that failed stays a failure: "no openings" is a claim only an answer can make (D315).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { z } from 'zod'
import type { AlarmArmMode, NcAlarmSensors, NcAlarmSettingsPatch } from '@dominevo/types'
import { errorText } from './nc-model.js'
import { callNcAction, useNcRead, type NcData } from './nc-api.js'
import {
  NcAlarmArmOutcomeSchema,
  NcAlarmConfigSchema,
  NcAlarmSensorsSchema,
  NcAlarmStatusSchema,
  ncAlarmPollMs,
  type NcAlarmArmOutcome,
  type NcAlarmConfig,
  type NcAlarmStatus,
} from './form/alarm-wire.js'
import { ALARM_OPENING_CAP_NAMES } from './form/alarm-settings-model.js'
import {
  alarmSensorsRefetchMs,
  parseAreas,
  parseDeviceFacts,
  parseDeviceIds,
  readAlarmSensorsChunked,
  answeredAreas,
  type AlarmDeviceFacts,
} from './form/alarm-reads.js'
import { beginAlarmSwitch, alarmSwitchOutcome, alarmSwitchPatch } from './form/alarm-sensor-table-model.js'
import type { AlarmSensorRow, AlarmSwitchBegin, AlarmSwitchWrite } from './form/alarm-sensor-table-model.js'
import type { PickerAreasRead } from './form/device-picker-model.js'

const Success = z.object({ success: z.literal(true) })

/** Re-run `reload` every `everyMs` while mounted; `false` = never. */
function usePoll(reload: () => void, everyMs: number | false): void {
  const latest = useRef(reload)
  latest.current = reload
  useEffect(() => {
    if (everyMs === false) return undefined
    const id = setInterval(() => latest.current(), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
}

/** `nc.getAlarmConfig`: the delays, the lists, the coverage and the live view. */
export function useAlarmConfig(): NcData<NcAlarmConfig> & {
  readonly set: (config: NcAlarmConfig) => void
} {
  const client = useCapClient()
  const read = useNcRead('alarm:config', () => callNcAction(client, 'nc.getAlarmConfig', {}, NcAlarmConfigSchema))
  const [override, setOverride] = useState<NcAlarmConfig | undefined>(undefined)
  const set = useCallback((config: NcAlarmConfig) => setOverride(config), [])
  // A newer answer from the read replaces a locally held one.
  useEffect(() => setOverride(undefined), [read.data])
  return { ...read, data: override ?? read.data, set }
}

/** The config NOW, never the cache: a Save merges its draft onto this answer. */
export function useFetchFreshAlarmConfig(): () => Promise<NcAlarmConfig> {
  const client = useCapClient()
  return useCallback(() => callNcAction(client, 'nc.getAlarmConfig', {}, NcAlarmConfigSchema), [client])
}

/** `nc.getAlarmStatus`, polled at the panel's own cadence (fast while a delay runs). */
export function useAlarmStatus(enabled: boolean): NcData<NcAlarmStatus> & { readonly at: number | null } {
  const client = useCapClient()
  const read = useNcRead(enabled ? 'alarm:status' : null, () =>
    callNcAction(client, 'nc.getAlarmStatus', {}, NcAlarmStatusSchema),
  )
  const stamp = useRef<number | null>(null)
  const seen = useRef<NcAlarmStatus | undefined>(undefined)
  if (seen.current !== read.data) {
    seen.current = read.data
    stamp.current = read.data === undefined ? null : Date.now()
  }
  usePoll(read.reload, enabled ? ncAlarmPollMs(read.data?.live?.state) : false)
  return { ...read, at: stamp.current }
}

export interface AlarmSetConfig {
  readonly save: (patch: NcAlarmSettingsPatch) => Promise<NcAlarmConfig | null>
  readonly pending: boolean
  readonly error: string | null
}

/** `nc.setAlarmConfig`: the hub's answer is what the page then shows. */
export function useSetAlarmConfig(): AlarmSetConfig {
  const client = useCapClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = useCallback(
    async (patch: NcAlarmSettingsPatch): Promise<NcAlarmConfig | null> => {
      setPending(true)
      setError(null)
      try {
        return await callNcAction(client, 'nc.setAlarmConfig', { patch }, NcAlarmConfigSchema)
      } catch (err) {
        setError(errorText(err))
        return null
      } finally {
        setPending(false)
      }
    },
    [client],
  )
  return { save, pending, error }
}

export interface AlarmPanelActions {
  readonly arm: (mode: AlarmArmMode) => Promise<NcAlarmArmOutcome | null>
  readonly armAnyway: (refusalId: string) => Promise<NcAlarmArmOutcome | null>
  readonly disarm: () => Promise<boolean>
  readonly error: string | null
}

/** Arm / Arm anyway / Disarm on the Notification Center's panel. A refusal RESOLVES (`outcome: 'refused'`). */
export function useAlarmPanelActions(): AlarmPanelActions {
  const client = useCapClient()
  const [error, setError] = useState<string | null>(null)
  return useMemo(
    () => ({
      error,
      arm: async (mode) => {
        setError(null)
        try {
          return await callNcAction(client, 'nc.armAlarm', { mode }, NcAlarmArmOutcomeSchema)
        } catch (err) {
          setError(errorText(err))
          return null
        }
      },
      armAnyway: async (refusalId) => {
        setError(null)
        try {
          return await callNcAction(client, 'nc.armAlarmAnyway', { refusalId }, NcAlarmArmOutcomeSchema)
        } catch (err) {
          setError(errorText(err))
          return null
        }
      },
      disarm: async () => {
        setError(null)
        try {
          await callNcAction(client, 'nc.disarmAlarm', {}, Success)
          return true
        } catch (err) {
          setError(errorText(err))
          return false
        }
      },
    }),
    [client, error],
  )
}

/** Every opening of the household (ids, then their rows) and the areas the table names them under. */
export interface HouseholdOpenings {
  readonly ids: NcData<readonly number[]>
  readonly rows: NcData<readonly AlarmDeviceFacts[]>
}

export function useHouseholdOpenings(): HouseholdOpenings {
  const client = useCapClient()
  const ids = useNcRead('alarm:opening-ids', async () => {
    const parsed = parseDeviceIds(
      await client.query('deviceManager', 'listDeviceIdsByCaps', { capNames: [...ALARM_OPENING_CAP_NAMES] }),
    )
    if (parsed === null) throw new Error('device ids by capability unreadable')
    return parsed
  })
  const openingIds = ids.data
  const key = openingIds === undefined || openingIds.length === 0 ? null : `alarm:opening-rows:${openingIds.join(',')}`
  const rows = useNcRead(key, async () => facts(client, openingIds ?? []))
  return { ids, rows }
}

async function facts(client: ReturnType<typeof useCapClient>, ids: readonly number[]): Promise<readonly AlarmDeviceFacts[]> {
  const sorted = [...new Set(ids)].sort((a, b) => a - b)
  const rows = parseDeviceFacts(
    await client.query('deviceManager', 'listAll', { projection: 'slim', deviceIds: sorted }),
  )
  if (rows === null) throw new Error('device lookup unreadable')
  const asked = new Set(sorted)
  return rows.filter((row) => asked.has(row.id))
}

/** A targeted read of just these devices (never the fleet). */
export function useDeviceFactsByIds(ids: readonly number[]): NcData<readonly AlarmDeviceFacts[]> {
  const client = useCapClient()
  const sorted = [...new Set(ids)].sort((a, b) => a - b)
  return useNcRead(sorted.length === 0 ? null : `alarm:facts:${sorted.join(',')}`, () => facts(client, sorted))
}

/** The areas as the pickers judge them: answered, failed or pending, a failure kept as a failure. */
export function useAlarmAreas(): PickerAreasRead {
  const client = useCapClient()
  const read = useNcRead('alarm:areas', async () => {
    const areas = parseAreas(await client.query('deviceManager', 'listAreas'))
    if (areas === null) throw new Error('listAreas answered without a list')
    return areas
  })
  return useMemo((): PickerAreasRead => {
    if (read.data !== undefined) return answeredAreas(read.data)
    return read.error !== null ? { state: 'failed' } : { state: 'pending' }
  }, [read.data, read.error])
}

/** The states of the asked openings, polled; a hub that refused the read by name is not asked again. */
export function useAlarmSensors(
  ids: readonly number[],
  active: boolean,
): NcData<NcAlarmSensors> {
  const client = useCapClient()
  const sorted = [...new Set(ids)].sort((a, b) => a - b)
  const read = useNcRead(sorted.length === 0 ? null : `alarm:sensors:${sorted.join(',')}`, () =>
    readAlarmSensorsChunked(sorted, async (chunk) =>
      callNcAction(client, 'nc.getAlarmSensors', { deviceIds: [...chunk] }, NcAlarmSensorsSchema),
    ),
  )
  usePoll(read.reload, sorted.length === 0 ? false : alarmSensorsRefetchMs(active, read.error))
  return read
}

export type AlarmSwitchNotice =
  | { readonly kind: 'refused'; readonly inFlight: AlarmSwitchWrite }
  | { readonly kind: 'not-landed'; readonly write: AlarmSwitchWrite }
  | { readonly kind: 'failed'; readonly write: AlarmSwitchWrite; readonly error: string }

export interface AlarmSwitch {
  readonly inFlight: AlarmSwitchWrite | null
  readonly notice: AlarmSwitchNotice | null
  readonly press: (mode: AlarmArmMode, row: AlarmSensorRow, kind: 'blocks' | 'secureOnArm', nextValue: boolean) => void
}

/** Pure: what a press does given the in-flight write. */
export function alarmSwitchPress(
  inFlight: AlarmSwitchWrite | null,
  mode: AlarmArmMode,
  row: AlarmSensorRow,
  kind: 'blocks' | 'secureOnArm',
  nextValue: boolean,
): AlarmSwitchBegin {
  return beginAlarmSwitch(inFlight, mode, row, kind, nextValue)
}

/**
 * One membership write at a time. The gate is a REF (two presses in one tick cannot both start), mirrored into
 * state for rendering. The hub's answer is what the page then shows: `landed` replaces the held config, anything
 * else is said and the config is re-read. No optimistic flip. This switch is a LIVE device control, not a
 * settings draft: it writes one `nonBlockingEdit` at once, so a Save never carries a whole list another admin's
 * switch could be reverted by.
 */
// save-discard: a per-opening alarm switch writes ONE edit at once, by design (planning#675, D697)
export function useAlarmSwitch(onLanded: (config: NcAlarmConfig) => void, onStale: () => void): AlarmSwitch {
  const client = useCapClient()
  const gate = useRef<AlarmSwitchWrite | null>(null)
  const [inFlight, setInFlight] = useState<AlarmSwitchWrite | null>(null)
  const [notice, setNotice] = useState<AlarmSwitchNotice | null>(null)

  const run = async (write: AlarmSwitchWrite): Promise<void> => {
    try {
      const answer = await callNcAction(
        client,
        'nc.setAlarmConfig',
        { patch: alarmSwitchPatch(write) },
        NcAlarmConfigSchema,
      )
      if (alarmSwitchOutcome(write, answer.settings).kind === 'landed') {
        onLanded(answer)
      } else {
        setNotice({ kind: 'not-landed', write })
        onStale()
      }
    } catch (err) {
      setNotice({ kind: 'failed', write, error: errorText(err) })
      onStale()
    } finally {
      gate.current = null
      setInFlight(null)
      // "Wait for it to finish" is stale the moment it has finished.
      setNotice((current) => (current?.kind === 'refused' ? null : current))
    }
  }

  const press: AlarmSwitch['press'] = (mode, row, kind, nextValue) => {
    const begin = alarmSwitchPress(gate.current, mode, row, kind, nextValue)
    if (begin.kind === 'refused') {
      setNotice({ kind: 'refused', inFlight: begin.inFlight })
      return
    }
    gate.current = begin.write
    setInFlight(begin.write)
    setNotice(null)
    void run(begin.write)
  }
  return { inFlight, notice, press }
}

