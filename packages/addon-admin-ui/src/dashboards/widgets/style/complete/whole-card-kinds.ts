/** Which devices keep the card of their page in the "Complete" style. Pure. */
import type { DeviceTile } from '@dominevo/types'
import { drawnDevice } from '../../../detail/use-device-detail'

/** The card of these is their picture: the page of the device draws it. */
const PICTURED: ReadonlySet<DeviceTile['kind']> = new Set(['camera', 'image'])

/**
 * The form of the style is made of what the hub offers of a device (`getDetail`), and of these it offers
 * less than their card has: what starts and stops a workload, the restart and the page of a gateway, the
 * test of a notifier, the portion and the settings of a feeder, the minutes of a fountain. The hub does
 * not say what it leaves out, so they are named here; one whose detail has it all leaves the list.
 */
const CARD_HAS_MORE: ReadonlySet<DeviceTile['kind']> = new Set([
  'workload',
  'gateway',
  'notifier',
  'pet-feeder',
  'pet-fountain',
])

/** Between a low and a high one, or none now: the detail has a control only for a single target. */
const hasNoSingleTarget = ({ kind, thermal }: DeviceTile): boolean =>
  kind === 'climate' && thermal !== undefined && thermal.target === null

/** The device whose whole card is drawn; `null` when the form of the style has all of its commands. */
export function wholeCardOf(tile: DeviceTile, deviceId: number): number | null {
  if (PICTURED.has(tile.kind)) return deviceId
  // A container is drawn as its main child: its own card only counts what is in it.
  return CARD_HAS_MORE.has(tile.kind) || hasNoSingleTarget(tile)
    ? drawnDevice(tile, deviceId)
    : null
}
