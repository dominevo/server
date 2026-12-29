import type { HmDevice } from 'nodehomematic'

/** One interface service of the CCU (`HmIP-RF`, `BidCos-RF`, `BidCos-Wired`, `VirtualDevices`). */
export interface HmInterfaceState {
  readonly name: string
  readonly connected: boolean
}

/**
 * Which of `names` a library interface id (`<central>-<interface>`) stands for. The library writes
 * it on every connection event and, lowercased, at the head of every data-point id.
 */
export function interfaceNameOf(id: string, names: readonly string[]): string | null {
  const wanted = id.toLowerCase()
  return (
    names.find((name) => {
      const known = name.toLowerCase()
      return wanted === known || wanted.endsWith(`-${known}`)
    }) ?? null
  )
}

/**
 * Whether the way to a device is open: `down` when one interface its data points sit on is not
 * connected, `unidentified` when none of its data points names an interface.
 */
export type HmDeviceLink = 'up' | 'down' | 'unidentified'

export function deviceLink(
  device: Pick<HmDevice, 'channels'>,
  interfaces: readonly HmInterfaceState[],
): HmDeviceLink {
  const names = interfaces.map((state) => state.name)
  const heads = new Set(
    device.channels.flatMap((channel) =>
      channel.dataPoints.map((point) => point.id.split(':')[0] ?? ''),
    ),
  )
  const own = new Set([...heads].map((head) => interfaceNameOf(head, names)))
  own.delete(null)
  if (own.size === 0) return 'unidentified'
  return interfaces.some((state) => own.has(state.name) && !state.connected) ? 'down' : 'up'
}
