/**
 * The members of a group device, for the `memberIds` of its detail (planning#1696).
 *
 * A group is a composed device whose block is a `group` helper. Every group publishes
 * `group-status`, so the caller of this module asks for no device without it, and a detail of
 * one costs nothing more. Other composed helpers (a sum, one read from history) publish it too,
 * and their caps and device row do not tell them from a group: their block is read, and it
 * answers that they are not one.
 *
 * The block is read from `core-blocks` inside the hub, where the admin gate of the cap does not
 * apply: what leaves here is ids only, each one judged by the caller's own visibility.
 */
import {
  COMPOSED_DEVICE_STABLE_ID_PREFIX,
  COMPOSER_ADDON_ID,
  type CoreBlock,
  compositionSourceKey,
  coreBlockComposition,
  helperMembers,
} from '@dominevo/types'
import type { DeviceListPort, SectionDevice } from '../camera-controls/linked-set.js'

/** The slice of `core-blocks` a group's members are read from. */
export interface CoreBlocksPort {
  get(input: { blockId: string }): Promise<{ readonly block: Pick<CoreBlock, 'source'> | null }>
}

export interface GroupMembersPorts {
  readonly deviceList: () => DeviceListPort | null
  readonly coreBlocks: () => CoreBlocksPort | null
}

const sourceKeyOf = (device: SectionDevice): string | null =>
  device.addonId === undefined || device.stableId === undefined
    ? null
    : compositionSourceKey({ addonId: device.addonId, stableId: device.stableId })

const blockIdOf = (device: SectionDevice): string | null =>
  device.addonId === COMPOSER_ADDON_ID &&
  device.stableId?.startsWith(COMPOSED_DEVICE_STABLE_ID_PREFIX) === true
    ? device.stableId.slice(COMPOSED_DEVICE_STABLE_ID_PREFIX.length)
    : null

/**
 * The device ids of the members of the group that `isNamed` keeps, in the group's order; `null`
 * when the device is not a group. A member with no device listed is left out. Throws when it
 * could not be read.
 */
export async function readGroupMemberIds(
  ports: GroupMembersPorts,
  deviceId: number,
  isNamed: (member: SectionDevice) => boolean,
): Promise<readonly number[] | null> {
  const list = ports.deviceList()
  const blocks = ports.coreBlocks()
  if (list === null || blocks === null) throw new Error('a source of the members is not there')
  const devices = await list.listAll({ projection: 'slim' })
  const group = devices.find((device) => device.id === deviceId)
  if (group === undefined) throw new Error('the device is not listed')
  const blockId = blockIdOf(group)
  if (blockId === null) return null
  const { block } = await blocks.get({ blockId })
  if (block === null) throw new Error('the block could not be read')
  const helper = coreBlockComposition(block)?.helper
  if (helper?.kind !== 'group') return null
  const idBySource = new Map(
    devices.flatMap((device): (readonly [string, number])[] => {
      const key = sourceKeyOf(device)
      return key === null || !isNamed(device) ? [] : [[key, device.id]]
    }),
  )
  const ids = helperMembers(helper).flatMap((member) => {
    const id = idBySource.get(compositionSourceKey(member.source))
    return id === undefined ? [] : [id]
  })
  return [...new Set(ids)]
}
