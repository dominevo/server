/**
 * A device renamed in zigbee2mqtt takes the new name in Dominevo, unless the operator renamed it
 * in Dominevo. The comparison base is DURABLE: the device keeps the last friendly name it saw in
 * its own config (`friendlyName`), so a rename made while Dominevo was down is found on the first
 * `bridge/devices` table after boot. The decision is pure; the device reads meta and writes.
 */
import type { IScopedLogger } from '@dominevo/types'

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
  /** The last friendly name this device saw; `null` on a row that never stored one. */
  readonly previousFriendlyName: string | null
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
    input.currentName === input.stableId ||
    (input.previousFriendlyName !== null && input.currentName === input.previousFriendlyName)
  return untouched
    ? { kind: 'rename', name: input.newFriendlyName }
    : { kind: 'keep', reason: 'operator-named' }
}

/** The slice of `ctx.api.deviceManager` the sync reads and writes. */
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

export interface Z2mFriendlyNameSync {
  readonly deviceId: number
  readonly stableId: string
  /** The friendly name stored in the device config, `null` when none was. */
  readonly stored: string | null
  readonly current: string
  readonly manager: Z2mRenameDeviceManager
  readonly logger: Pick<IScopedLogger, 'info'>
}

/**
 * Compare the server's friendly name with the stored one and apply the decision. Resolves to the
 * name the caller must now store, or `null` when nothing changed or the write did not happen (the
 * base is then left as it was, so the next table retries). A kept operator name is logged, and
 * the new friendly name is still stored: the operator's choice was seen once, not re-judged.
 */
export async function syncFriendlyName(input: Z2mFriendlyNameSync): Promise<string | null> {
  if (input.stored === input.current) return null
  const meta = await input.manager.loadMeta({ deviceId: input.deviceId })
  if (meta === null) return null
  const decision = z2mNameWrite({
    currentName: meta.name,
    userNamed: meta.userNamed,
    previousFriendlyName: input.stored,
    newFriendlyName: input.current,
    stableId: input.stableId,
  })
  if (decision.kind === 'keep') {
    if (decision.reason === 'operator-named') {
      input.logger.info('zigbee2mqtt: device renamed remotely; the name set in Dominevo is kept', {
        tags: { deviceId: input.deviceId },
        meta: { remoteName: input.current, name: meta.name },
      })
    }
    return input.current
  }
  await input.manager.setName({
    deviceId: input.deviceId,
    name: decision.name,
    stampUserNamed: false,
  })
  input.logger.info('zigbee2mqtt: device took its new zigbee2mqtt name', {
    tags: { deviceId: input.deviceId },
    meta: { from: meta.name, name: decision.name },
  })
  return input.current
}
