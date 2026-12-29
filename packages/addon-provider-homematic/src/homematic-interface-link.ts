import type { HmDevice } from 'nodehomematic'

/** One interface service of the CCU (`HmIP-RF`, `BidCos-RF`, `BidCos-Wired`, `VirtualDevices`). */
export interface HmInterfaceState {
  readonly name: string
  readonly link: HmInterfaceLink
}

/** `unconfirmed`: another interface was lost, and this one has not answered since. */
export type HmInterfaceLink = 'up' | 'unconfirmed' | 'down'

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

/** The worst link among some interfaces. */
export function worstLink(interfaces: readonly HmInterfaceState[]): HmInterfaceLink {
  const links = new Set(interfaces.map((state) => state.link))
  if (links.has('down')) return 'down'
  return links.has('unconfirmed') ? 'unconfirmed' : 'up'
}

/**
 * The way to a device: the worst link among the interfaces its data points sit on, or
 * `unidentified` when none of its data points names an interface.
 */
export type HmDeviceLink = HmInterfaceLink | 'unidentified'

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
  return worstLink(interfaces.filter((state) => own.has(state.name)))
}
