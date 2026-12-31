/**
 * The remote of a player, in its sheet and on its tile: the kit's pad, which draws the saved layout,
 * sends a key, repeats a held one and says what did not land. The pad is taken away whenever a
 * command of this app may not leave, or nobody is looking: taking it away ends a held key.
 */
import { useKitFrameActive } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { KitRemotePad } from '../kit-parts'

export interface DeviceRemoteProps {
  readonly deviceId: number
  /** The values are from before, the hub is not there, or the device is gone. */
  readonly off: boolean
}

export function DeviceRemote({ deviceId, off }: DeviceRemoteProps): ReactElement | null {
  const looking = useKitFrameActive()
  if (off || !looking) return null
  return <KitRemotePad deviceId={deviceId} />
}
