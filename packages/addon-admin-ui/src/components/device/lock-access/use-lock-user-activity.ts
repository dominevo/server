/**
 * What the Access tab knows live about a lock (planning#1683): the operation on the slice and
 * when the user table was last read. Both arrive by push, so an opening shows without a reload.
 */
import type { LockOperation } from '@dominevo/types'
import { useDeviceProxy, useDeviceStateSlice, useSystem } from '@dominevo/ui-library'

export interface LockLive {
  readonly latest: LockOperation | null
  /** `null` until the slice is known; a change means the table was read or edited. */
  readonly tableReadAt: number | null
}

export function useLockLive(deviceId: number): LockLive {
  const system = useSystem()
  const device = useDeviceProxy(system.trpcClient, deviceId)
  const control = useDeviceStateSlice(device?.state.lockControl)
  const table = useDeviceStateSlice(device?.state.lockCredentials)
  return { latest: control?.lastOperation ?? null, tableReadAt: table?.refreshedAt ?? null }
}
