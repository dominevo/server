import type {
  DeviceIdentifierKey,
  DeviceIdentifierOrigin,
  RawDeviceIdentifiers,
} from '@dominevo/types'
import type { DlnaDeviceConfig } from './config.js'

/** A time-based UUID: its last twelve digits are the network card of the device that made it. */
const TIME_BASED = /^[0-9a-f]{8}-[0-9a-f]{4}-1[0-9a-f]{3}-[0-9a-f]{4}-([0-9a-f]{12})$/
/** Set in the first byte when those digits are random and not a network card. */
const MULTICAST_BIT = 0x01

/** The MAC inside a renderer's id, when the id is of the kind that carries one. */
export function macOfUdn(udn: string): string | null {
  const node = TIME_BASED.exec(udn)?.[1]
  if (node === undefined) return null
  return (Number.parseInt(node.slice(0, 2), 16) & MULTICAST_BIT) === 0 ? node : null
}

/** Nobody read the MAC off the device: it is worked out from the id. */
export const RENDERER_IDENTITY_ORIGIN: Readonly<
  Partial<Record<DeviceIdentifierKey, DeviceIdentifierOrigin>>
> = { mac: 'derived' }

/** What a renderer is, for the hub to tell that another add-on has the same TV (D1059). */
export function rendererIdentity(
  config: Pick<DlnaDeviceConfig, 'udn' | 'host'>,
): RawDeviceIdentifiers {
  return {
    mac: macOfUdn(config.udn),
    vendorUid: { vendor: 'upnp', id: config.udn },
    ip: config.host,
  }
}
