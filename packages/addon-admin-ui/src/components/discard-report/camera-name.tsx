import { DeviceName } from '@dominevo/ui-library'
import type { Device } from '../../hooks/useDevice'

/** The camera's name, or its id while the device list has not named it. */
export function CameraName({
  deviceId,
  devices,
}: {
  readonly deviceId: number
  readonly devices: readonly Device[]
}) {
  const device = devices.find((d) => d.id === deviceId)
  return device ? <DeviceName device={device} form="compact" /> : <span>{`#${deviceId}`}</span>
}
