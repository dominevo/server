/** The controls of the detail a large tile also draws: the colours of a light, the steps of a fan. */
import type { DetailControl, DeviceTile } from '@dominevo/types'
import { useAuth } from '../../../contexts/auth-context'
import { useDeviceDetail } from '../../detail/use-device-detail'

export interface DetailControls {
  /** The controls of one row, by the id of the row. */
  readonly ofRow: (row: string) => readonly DetailControl[]
  readonly find: <K extends DetailControl['kind']>(
    kind: K,
    id: string,
  ) => Extract<DetailControl, { readonly kind: K }> | undefined
}

/** Empty until it is read, and when it cannot be: the tile works without. */
export function useLargeDetail(tile: DeviceTile, deviceId: number): DetailControls {
  const { user } = useAuth()
  const read = useDeviceDetail(user?.id ?? '', deviceId)
  const rows = read.status === 'ok' && tile.state !== 'offline' ? read.detail.rows : []
  const all = rows.flatMap(({ controls }) => controls)
  return {
    ofRow: (row) => rows.find(({ id }) => id === row)?.controls ?? [],
    find: <K extends DetailControl['kind']>(kind: K, id: string) =>
      all.find(
        (one): one is Extract<DetailControl, { readonly kind: K }> =>
          one.kind === kind && one.id === id,
      ),
  }
}
