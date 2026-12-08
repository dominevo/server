/**
 * A device renamed in zigbee2mqtt takes the new name in Dominevo, unless the operator renamed it
 * in Dominevo. The decision is pure; the addon reads the device meta and performs the write.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { Z2mDevice } from './z2m-protocol.js'

/** One device whose `friendly_name` changed between two `bridge/devices` tables. */
export interface Z2mRename {
  readonly ieee: string
  readonly previousName: string
  readonly newName: string
}

/** Devices present in both tables whose friendly name differs. A first table renames nothing. */
export function z2mRenames(
  previous: ReadonlyMap<string, Z2mDevice>,
  next: ReadonlyMap<string, Z2mDevice>,
): readonly Z2mRename[] {
  const out: Z2mRename[] = []
  for (const [ieee, device] of next) {
    const before = previous.get(ieee)
    if (before === undefined || before.friendly_name === device.friendly_name) continue
    out.push({
      ieee,
      previousName: before.friendly_name,
      newName: device.friendly_name,
    })
  }
  return out
}

export type Z2mNameWrite =
  | {
      readonly kind: 'keep'
      readonly reason: 'already-named' | 'operator-named'
    }
  | { readonly kind: 'rename'; readonly name: string }

export interface Z2mNameWriteInput {
  readonly currentName: string
  /** `undefined` is a legacy row that never recorded who named it. */
  readonly userNamed: boolean | undefined
  readonly previousFriendlyName: string
  readonly newFriendlyName: string
  readonly stableId: string
}

/**
 * Whether an adopted device may take the new friendly name. A system rename is sent with
 * `stampUserNamed: false`, which the device-manager refuses on a `userNamed` row.
 */
export function z2mNameWrite(input: Z2mNameWriteInput): Z2mNameWrite {
  if (input.currentName === input.newFriendlyName) return { kind: 'keep', reason: 'already-named' }
  if (input.userNamed === true) return { kind: 'keep', reason: 'operator-named' }
  if (input.userNamed === false) return { kind: 'rename', name: input.newFriendlyName }
  const untouched =
    input.currentName === input.previousFriendlyName || input.currentName === input.stableId
  return untouched
    ? { kind: 'rename', name: input.newFriendlyName }
    : { kind: 'keep', reason: 'operator-named' }
}

/** The slice of `ctx.api.deviceManager` the rename reads and writes. */
export interface Z2mRenameDeviceManager {
  readonly loadMeta: (input: {
    deviceId: number
  }) => Promise<{ readonly name: string; readonly userNamed?: boolean } | null>
  readonly setName: (input: {
    deviceId: number
    name: string
    stampUserNamed: false
  }) => Promise<unknown>
}

export interface Z2mRenameDeps {
  readonly integrationId: string
  /** Equipment (ieee) to device id, for the integration's adopted devices. */
  readonly adopted: () => Promise<ReadonlyMap<string, number>>
  readonly manager: Z2mRenameDeviceManager
  readonly logger: Pick<IScopedLogger, 'info' | 'warn'>
}

/** Apply a batch of renames to the adopted devices; an operator's own name is kept and logged. */
export async function applyZ2mRenames(
  deps: Z2mRenameDeps,
  renames: readonly Z2mRename[],
): Promise<void> {
  const adopted = await deps.adopted()
  for (const rename of renames) {
    const deviceId = adopted.get(rename.ieee)
    if (deviceId === undefined) continue
    const meta = await deps.manager.loadMeta({ deviceId })
    if (meta === null) continue
    const decision = z2mNameWrite({
      currentName: meta.name,
      userNamed: meta.userNamed,
      previousFriendlyName: rename.previousName,
      newFriendlyName: rename.newName,
      stableId: `provider-zigbee-z2m:${deps.integrationId}:${rename.ieee}`,
    })
    if (decision.kind === 'keep') {
      if (decision.reason === 'operator-named') {
        deps.logger.info('zigbee2mqtt: device renamed remotely; the name set in Dominevo is kept', {
          tags: { deviceId },
          meta: { remoteName: rename.newName, name: meta.name },
        })
      }
      continue
    }
    await deps.manager.setName({
      deviceId,
      name: decision.name,
      stampUserNamed: false,
    })
    deps.logger.info('zigbee2mqtt: device took its new zigbee2mqtt name', {
      tags: { deviceId },
      meta: { from: meta.name, name: decision.name },
    })
  }
}
