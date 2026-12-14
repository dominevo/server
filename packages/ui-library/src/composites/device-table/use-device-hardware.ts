/**
 * The hardware identity (`metadata`: manufacturer, model, …) of the rows on screen.
 *
 * A fleet listing asks for the `slim` projection, which carries NO `metadata`
 * (`deviceManager.listAll` documents it: the column is the largest of the row and the
 * per-device read behind it is skipped). The Hardware column therefore read an empty
 * blob for every device. The table asks again, for the ids of the page it draws and
 * only those, with the full projection — a page of rows, never the fleet — and the
 * column reads the answer.
 */
import { useMemo } from 'react'
import { useDeviceManagerListAll } from '../../generated/system-hooks'
import type { DeviceItemDevice } from '../device-item/helpers'

export type HardwareById = ReadonlyMap<number, Readonly<Record<string, unknown>>>

/**
 * What the table knows about the hardware it asked for. `pending` and `failed` are NOT
 * "no hardware": only an `answered` listing that carries nothing for a row says so.
 * `idle` = nothing to ask (every row already carries its metadata).
 */
export type HardwareStatus = 'idle' | 'pending' | 'answered' | 'failed'

export interface DeviceHardware {
  readonly byId: HardwareById
  readonly status: HardwareStatus
}

const NONE: HardwareById = new Map()

/**
 * Where `row`'s hardware stands: `known` (it carries it, or the listing answered), `pending`
 * (asked, unanswered: a Skeleton) or `failed` (the ask failed: an empty cell, nothing to wait for).
 */
export type RowHardwareState = 'known' | 'pending' | 'failed'

export function rowHardwareState(
  row: DeviceItemDevice,
  hardware: DeviceHardware,
): RowHardwareState {
  if (row.metadata !== null && row.metadata !== undefined) return 'known'
  if (hardware.byId.has(row.id)) return 'known'
  if (hardware.status === 'pending') return 'pending'
  return hardware.status === 'failed' ? 'failed' : 'known'
}

/** The rows that still need their metadata: a slim row carries `null`. */
export function idsMissingHardware(rows: readonly DeviceItemDevice[]): readonly number[] {
  const ids = new Set<number>()
  for (const row of rows) {
    if (row.metadata === null || row.metadata === undefined) ids.add(row.id)
  }
  return [...ids].sort((a, b) => a - b)
}

/** `row` with the metadata the full listing answered for it, when its own is absent. */
export function withHardware(row: DeviceItemDevice, byId: HardwareById): DeviceItemDevice {
  if (row.metadata !== null && row.metadata !== undefined) return row
  const metadata = byId.get(row.id)
  return metadata === undefined ? row : { ...row, metadata }
}

// Top-level rows only: accessory rows have no Hardware column.
export function useDeviceHardware(rows: readonly DeviceItemDevice[]): DeviceHardware {
  const key = idsMissingHardware(rows).join(',')
  const input = useMemo(
    () => ({
      deviceIds: key === '' ? [] : key.split(',').map(Number),
      projection: 'full' as const,
    }),
    [key],
  )
  const { data, isError } = useDeviceManagerListAll(input, { enabled: key !== '' })
  return useMemo(() => {
    if (key === '') return { byId: NONE, status: 'idle' }
    if (data === undefined) return { byId: NONE, status: isError === true ? 'failed' : 'pending' }
    const byId = new Map<number, Readonly<Record<string, unknown>>>()
    for (const row of data) {
      if (row.metadata !== null && row.metadata !== undefined) byId.set(row.id, row.metadata)
    }
    return { byId, status: 'answered' }
  }, [data, isError, key])
}
