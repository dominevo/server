/**
 * "Used by" for the remote extension (config-extension): a remote's stored
 * configuration names other devices — each button binding is a cap call on ONE
 * device, and the configuration names a default transmitter. The owner's
 * record is the remote's own configuration (`media-player-commands.getCommands` / `setCommands`),
 * so a removal edits THAT, planned on a configuration read at Save (D49).
 */
import type { MediaCommandMap } from '@dominevo/types'
import type { UsedByEntry } from './used-by-model'

/** A remote's stored configuration with the device that owns it. */
export interface StoredRemote {
  readonly deviceId: number
  readonly name: string
  readonly config: MediaCommandMap
}

export function remoteUsageKey(remoteDeviceId: number): string {
  return `config-extension:remote:${String(remoteDeviceId)}`
}

export function remoteBlockId(remoteDeviceId: number): string {
  return `remote:${String(remoteDeviceId)}`
}

function bindingRoles(config: MediaCommandMap, deviceId: number): readonly string[] {
  return Object.entries(config.roles)
    .filter(([, binding]) => binding.action.deviceId === deviceId)
    .map(([role]) => role)
}

/** The remotes whose buttons command this device, or that send through it. */
export function remoteEntries(
  deviceId: number,
  remotes: readonly StoredRemote[],
): readonly UsedByEntry[] {
  return remotes.flatMap((remote): readonly UsedByEntry[] => {
    const roles = bindingRoles(remote.config, deviceId)
    const transmitter = remote.config.defaultTransmitterId === deviceId
    if (roles.length === 0 && !transmitter) return []
    return [
      {
        key: remoteUsageKey(remote.deviceId),
        kind: 'config-extension',
        blockId: remoteBlockId(remote.deviceId),
        ownerName: remote.name,
        ownerDeviceId: remote.deviceId,
        detail: [...roles, ...(transmitter ? ['transmitter'] : [])].join(', '),
      },
    ]
  })
}

export type RemoteRemovalPlan =
  | { readonly kind: 'gone' }
  | { readonly kind: 'update'; readonly config: MediaCommandMap }

/** The configuration without the bindings that command this device and without it as the transmitter. */
export function planRemoteRemoval(config: MediaCommandMap, deviceId: number): RemoteRemovalPlan {
  const roles = bindingRoles(config, deviceId)
  const transmitter = config.defaultTransmitterId === deviceId
  if (roles.length === 0 && !transmitter) return { kind: 'gone' }
  return {
    kind: 'update',
    config: {
      ...config,
      defaultTransmitterId: transmitter ? null : config.defaultTransmitterId,
      roles: Object.fromEntries(
        Object.entries(config.roles).filter(([role]) => !roles.includes(role)),
      ),
    },
  }
}
