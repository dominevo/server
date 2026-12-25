/**
 * Removing one Zigbee device: off the network first, then out of Dominevo with its children. The
 * network page and the admin action both go through `Z2mNodeRemoval`, and each step is logged
 * against the device. Nothing here reads "missing from a list" as a removal (D865): a deletion only
 * ever follows an explicit request for that one device.
 */
import { errMsg, type IScopedLogger } from '@dominevo/types'
import { Z2M_SYSTEM, updateEquipmentOf } from './z2m-device-config.js'
import type { Z2mHub } from './z2m-hub.js'
import { type RemoveRequest, requestRemove } from './z2m-join.js'
import type { Z2mDevice } from './z2m-protocol.js'
import type { Z2mSession } from './z2m-session.js'

const IEEE_ADDRESS = /^0x[0-9a-f]{16}$/i
const NOT_CONNECTED = 'the Zigbee2MQTT server is not connected'

/** The stable id of a device of an integration; `equipment` is the IEEE address, or `gateway`. */
export function stableIdOf(integrationId: string, equipment: string): string {
  return `${Z2M_SYSTEM}:${integrationId}:${equipment}`
}

/** A stored device row of this addon, as far as a removal reads it. */
export interface PersistedRow {
  readonly id: number
  readonly stableId: string
}

export interface DominevoDevicePorts {
  /** Every stored device of this addon; a failed read throws, it is never an empty answer. */
  readonly listPersisted: () => Promise<readonly PersistedRow[]>
  /** The normal removal of a device and its children (tombstone, D865). */
  readonly remove: (deviceId: number) => Promise<void>
}

export interface DominevoDevices {
  /** The Dominevo devices of the node `ieee`, the device itself first; empty = never adopted. */
  readonly find: (integrationId: string, ieee: string) => Promise<readonly number[]>
  readonly remove: (deviceId: number) => Promise<void>
}

/**
 * Found by stable id, not through the hub's binding: a firmware child binds the address of its
 * parent, so the binding may name the child. A flat firmware device adopted beside the device,
 * before it became a child (D1145), belongs to the same node; real children go with their parent.
 */
export function dominevoDevicesOf(ports: DominevoDevicePorts): DominevoDevices {
  return {
    find: async (integrationId, ieee) => {
      const rows = await ports.listPersisted()
      return [ieee, updateEquipmentOf(ieee)]
        .map((equipment) => stableIdOf(integrationId, equipment))
        .flatMap((stableId) => rows.filter((row) => row.stableId === stableId))
        .map((row) => row.id)
    },
    remove: ports.remove,
  }
}

export type NodeRemovalOutcome =
  | { readonly kind: 'removed' }
  /** Nothing was removed anywhere. */
  | { readonly kind: 'refused'; readonly error: string }
  /** Off the network, still in Dominevo: asking again deletes it. */
  | { readonly kind: 'not-deleted'; readonly ieee: string; readonly error: string }
  /** Neither the server nor Dominevo knows it. */
  | { readonly kind: 'unknown' }

interface RemovalLine {
  readonly tags: { readonly deviceId: number } | undefined
  readonly meta: Readonly<Record<string, unknown>>
}

export class Z2mNodeRemoval {
  constructor(
    private readonly hub: Z2mHub,
    private readonly logger: IScopedLogger,
    private readonly devices: DominevoDevices,
  ) {}

  /** `input.id` is an IEEE address, in any case, or the friendly name of a listed device. */
  async remove(session: Z2mSession, input: RemoveRequest): Promise<NodeRemovalOutcome> {
    const listed = listedDevice(session, input.id)
    const ieee = listed?.ieee_address ?? addressOf(input.id)
    if (ieee === null) {
      // Free text never reaches a stable id: `gateway` or `<ieee>#update` would name another device.
      const line = this.lineOf(session, input.id, input, [])
      if (session.connection !== 'online') return this.refuse(line, NOT_CONNECTED)
      this.refuse(line, 'the network does not list it, and it is not an address')
      return { kind: 'unknown' }
    }
    if (listed?.type === 'Coordinator' || sameAddress(ieee, coordinatorOf(session))) {
      return this.refuse(this.lineOf(session, ieee, input, []), 'the coordinator cannot be removed')
    }
    let deviceIds: readonly number[]
    try {
      deviceIds = await this.devices.find(session.integrationId, ieee)
    } catch (err: unknown) {
      const error = `The Dominevo devices could not be read, so nothing was removed: ${errMsg(err)}`
      return this.refuse(this.lineOf(session, ieee, input, []), error)
    }
    const line = this.lineOf(session, ieee, input, deviceIds)
    this.logger.info('zigbee2mqtt: removal asked', line)
    if (listed === null) {
      if (session.connection !== 'online') return this.refuse(line, NOT_CONNECTED)
      // A server that was reset lists its coordinator alone: every device would look gone. A list
      // that lost only some of its devices cannot be told apart from a real removal here.
      if (!listsANode(session)) {
        return this.refuse(
          line,
          'the Zigbee2MQTT server lists no device, so it cannot confirm that this one left the network. Delete the device from its own page in Dominevo',
        )
      }
      if (deviceIds.length === 0) {
        this.refuse(line, 'neither the network nor Dominevo has this device')
        return { kind: 'unknown' }
      }
    } else {
      // An address goes out as the server spells it, a name as it was typed.
      const id = listed.friendly_name === input.id ? input.id : ieee
      const outcome = await requestRemove(session, { ...input, id })
      if (!outcome.removed) return this.refuse(line, outcome.error)
      this.logger.info('zigbee2mqtt: removal accepted', line)
    }
    return this.deleteFromDominevo(ieee, deviceIds)
  }

  private async deleteFromDominevo(
    ieee: string,
    deviceIds: readonly number[],
  ): Promise<NodeRemovalOutcome> {
    for (const deviceId of deviceIds) {
      const line = { tags: { deviceId }, meta: { ieee } }
      try {
        await this.devices.remove(deviceId)
      } catch (err: unknown) {
        const reason = errMsg(err)
        this.logger.warn('zigbee2mqtt: the device left the network but was not deleted', {
          ...line,
          meta: { ieee, error: reason },
        })
        return {
          kind: 'not-deleted',
          ieee,
          error: `The device left the Zigbee network, but it was not deleted from Dominevo: ${reason}`,
        }
      }
      this.logger.info('zigbee2mqtt: device deleted in Dominevo', line)
    }
    return { kind: 'removed' }
  }

  private refuse(line: RemovalLine, error: string): NodeRemovalOutcome {
    this.logger.warn('zigbee2mqtt: removal refused', { ...line, meta: { ...line.meta, error } })
    return { kind: 'refused', error }
  }

  /** Tagged with the device itself, else with the integration's Gateway. */
  private lineOf(
    session: Z2mSession,
    ieee: string,
    input: RemoveRequest,
    deviceIds: readonly number[],
  ): RemovalLine {
    const own = deviceIds[0]
    const tags =
      own === undefined ? this.hub.tagsFor(session.integrationId, ieee) : { deviceId: own }
    return {
      tags: tags ?? undefined,
      meta: {
        ieee,
        asked: input.id,
        force: input.force,
        block: input.block,
        adopted: own !== undefined,
        ...(tags === null ? { noDeviceId: 'the Gateway is not bound yet' } : {}),
      },
    }
  }
}

/** The listed device named by a friendly name or an IEEE address. */
function listedDevice(session: Z2mSession, id: string): Z2mDevice | null {
  for (const device of session.deviceTable().values()) {
    if (device.friendly_name === id || sameAddress(device.ieee_address, id)) return device
  }
  return null
}

/** `id` as the stable ids spell an address (lower case); null when it is anything else. */
function addressOf(id: string): string | null {
  return IEEE_ADDRESS.test(id) ? id.toLowerCase() : null
}

function sameAddress(a: string, b: string | null): boolean {
  return a.toLowerCase() === b?.toLowerCase()
}

function coordinatorOf(session: Z2mSession): string | null {
  return session.bridgeInfo?.coordinator?.ieee_address ?? null
}

/** Whether the server lists any device beside its coordinator. */
function listsANode(session: Z2mSession): boolean {
  const coordinator = coordinatorOf(session)
  return [...session.deviceTable().values()].some(
    (device) => device.type !== 'Coordinator' && !sameAddress(device.ieee_address, coordinator),
  )
}
