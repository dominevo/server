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

const NONE: HardwareById = new Map()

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

export function useDeviceHardware(rows: readonly DeviceItemDevice[]): HardwareById {
  const key = idsMissingHardware(rows).join(',')
  const input = useMemo(
    () => ({
      deviceIds: key === '' ? [] : key.split(',').map(Number),
      projection: 'full' as const,
    }),
    [key],
  )
  const { data } = useDeviceManagerListAll(input, { enabled: key !== '' })
  return useMemo(() => {
    if (data === undefined) return NONE
    const byId = new Map<number, Readonly<Record<string, unknown>>>()
    for (const row of data) {
      if (row.metadata !== null && row.metadata !== undefined) byId.set(row.id, row.metadata)
    }
    return byId
  }, [data])
}
