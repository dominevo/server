/**
 * The `media-player-commands` cap (planning#1340): the command map of a media
 * player — the operator's overrides, sources and power style — kept in the
 * device's settings store, and `describe`, the resolution of every role as the
 * ONE resolver (`media-roles.ts`) sees it.
 */
import {
  type IMediaPlayerCommandsProvider,
  type MediaCommandMap,
  remoteSourceDigitRoles,
} from '@dominevo/types'
import type { MediaRoleResolver } from './media-roles.js'

/** Per-device command map, kept in the device's settings store. */
export interface MediaCommandsStore {
  read(deviceId: number): Promise<MediaCommandMap>
  write(deviceId: number, commands: MediaCommandMap): Promise<void>
}

export interface MediaCommandsServiceDeps {
  readonly store: MediaCommandsStore
  readonly roles: MediaRoleResolver
  readonly isMediaPlayer: (deviceId: number) => Promise<boolean>
  /** The map changed: holds on the old one end and the slice follows the new sources. */
  readonly onChanged: (deviceId: number) => Promise<void>
}

export class MediaCommandsService implements IMediaPlayerCommandsProvider {
  constructor(private readonly deps: MediaCommandsServiceDeps) {}

  readonly getCommands: IMediaPlayerCommandsProvider['getCommands'] = async ({ deviceId }) =>
    this.deps.store.read(deviceId)

  readonly setCommands: IMediaPlayerCommandsProvider['setCommands'] = async ({
    deviceId,
    commands,
  }) => {
    if (!(await this.deps.isMediaPlayer(deviceId))) {
      return {
        status: 'refused',
        reason: 'not-a-media-player',
        detail: `device ${deviceId} is not a media player`,
      }
    }
    const unresolved = await this.unresolvedStep(deviceId, commands)
    if (unresolved !== null) {
      return { status: 'refused', reason: 'unresolved-step', detail: unresolved }
    }
    await this.deps.store.write(deviceId, commands)
    await this.deps.onChanged(deviceId)
    return { status: 'saved' }
  }

  readonly describe: IMediaPlayerCommandsProvider['describe'] = async ({ deviceId }) =>
    (await this.deps.roles.view(deviceId)).describe()

  /**
   * Every digit of a number-typed source must resolve (an override of the map
   * being saved, a native key, an own method): a source that presses a role
   * nothing answers would send half a number. A source with a binding presses
   * no role.
   */
  private async unresolvedStep(
    deviceId: number,
    commands: MediaCommandMap,
  ): Promise<string | null> {
    const view = (await this.deps.roles.view(deviceId)).withCommands(commands)
    for (const source of commands.sources) {
      for (const role of remoteSourceDigitRoles(source)) {
        if (!view.reachable(role))
          return `"${source.name}" presses ${role}, which does nothing on this device`
      }
    }
    return null
  }
}
