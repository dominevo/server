/**
 * What a device last reported for one capability, as its card reads it, for what no tile and no
 * detail carries. `undefined` until it is known, and when it cannot be read.
 */
import type { DeviceTile } from '@dominevo/types'
import { useDeviceCapSlice, useTrpcClient } from '@dominevo/ui-library'

interface Parser<T> {
  readonly safeParse: (value: unknown) => { readonly data?: T | undefined }
}

export function useSlice<T>(tile: DeviceTile, cap: string, schema: Parser<T>): T | undefined {
  const client = useTrpcClient()
  const deviceId = tile.ref.kind === 'device' ? tile.ref.deviceId : tile.authority
  const slice = useDeviceCapSlice(client, deviceId, cap)
  return schema.safeParse(slice).data
}
