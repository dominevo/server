/**
 * THE role resolution of a media player (planning#1340): one function that
 * answers, for a device and a role, WHERE the press comes from:
 *
 *   override (the operator's command map) → native (a key the driver lists)
 *   → own-method (a method the player has: play, volume, …) → absent.
 *
 * `media-player.sendKey` / `listKeys`, the remote's `sendCommand`, the
 * media-command redirect and `turnOn` / `turnOff` all ask this and nothing else:
 * a path that resolved a role on its own would answer differently for the same
 * key. Power has one decision too (`decidePowerStyle`): a discrete on / off pair
 * when both resolve, else one toggle key plus an assumed state, unless the map
 * forces a style.
 */
import {
  decidePowerStyle,
  DeviceFeature,
  isRemoteWidgetRole,
  type IScopedLogger,
  type MediaCommandMap,
  type MediaCommandsDescription,
  type MediaPowerResolution,
  type RemoteBinding,
  REMOTE_KNOWN_ROLES,
  REMOTE_ROLE_VOCABULARY,
  customKeyOfRole,
} from '@dominevo/types'

/** What a player's own method does for a key (the media-player methods, by name). */
export type OwnKeyAction =
  | { readonly method: 'play' | 'pause' | 'stop' | 'next' | 'previous' }
  | {
      readonly method: 'volumeUp' | 'volumeDown' | 'channelUp' | 'channelDown'
      readonly steps: number
    }
  | { readonly method: 'setMute'; readonly muted: boolean }

/** The state a toggle key needs; `null` when no reading is known. */
export interface OwnKeyReading {
  readonly state: string
  readonly isMuted: boolean | null
}

const OWN_KEYS_BY_FEATURE: readonly (readonly [DeviceFeature, readonly string[]])[] = [
  [DeviceFeature.MediaPlayerStop, ['stop']],
  [DeviceFeature.MediaPlayerNext, ['next']],
  [DeviceFeature.MediaPlayerPrevious, ['previous']],
  [DeviceFeature.MediaPlayerVolumeStep, ['volume_up', 'volume_down']],
  [DeviceFeature.MediaPlayerChannelStep, ['channel_up', 'channel_down']],
  [DeviceFeature.MediaPlayerMute, ['mute']],
]

/**
 * The keys a driver-read player presses with its OWN methods: play and pause are
 * methods every media player has; the rest follow its features. Power is not
 * here: it is a state, not a key (`turnOn` / `turnOff`).
 */
export function ownKeysOf(features: ReadonlySet<string>): readonly string[] {
  return [
    'play',
    'pause',
    'play_pause',
    ...OWN_KEYS_BY_FEATURE.filter(([feature]) => features.has(feature)).flatMap(
      ([, roles]) => roles,
    ),
  ]
}

/** The own-method call a derived key stands for, or `null` for a role that is not derived. */
export function ownKeyAction(
  role: string,
  repeat: number,
  reading: OwnKeyReading | null,
): OwnKeyAction | null {
  switch (role) {
    case 'play':
    case 'pause':
    case 'stop':
    case 'next':
    case 'previous':
      return { method: role }
    case 'play_pause':
      return { method: reading?.state === 'playing' ? 'pause' : 'play' }
    case 'volume_up':
      return { method: 'volumeUp', steps: repeat }
    case 'volume_down':
      return { method: 'volumeDown', steps: repeat }
    case 'channel_up':
      return { method: 'channelUp', steps: repeat }
    case 'channel_down':
      return { method: 'channelDown', steps: repeat }
    case 'mute':
      return { method: 'setMute', muted: reading?.isMuted !== true }
    default:
      return null
  }
}

export type MediaRoleResolution =
  | { readonly resolution: 'override'; readonly binding: RemoteBinding }
  | { readonly resolution: 'native' }
  | { readonly resolution: 'own-method' }
  | { readonly resolution: 'absent' }

/** Where the command map of a device is read from. */
export interface MediaCommandsReader {
  read(deviceId: number): Promise<MediaCommandMap>
}

export interface MediaRoleResolverDeps {
  readonly commands: MediaCommandsReader
  /** Whether a driver's native media-player cap READS the device. */
  readonly hasNative: (deviceId: number) => boolean
  /** The `keys` of the native status; called only when `hasNative` says there is one. */
  readonly nativeKeys: (deviceId: number) => Promise<readonly string[]>
  /** The device's features (read only for a player a driver reads). */
  readonly features: (deviceId: number) => Promise<ReadonlySet<string>>
  readonly logger: IScopedLogger
}

/** The three sources of a device's roles, read once, then asked per role. */
export class MediaRoleView {
  constructor(
    readonly commands: MediaCommandMap,
    private readonly native: ReadonlySet<string>,
    private readonly own: ReadonlySet<string>,
  ) {}

  resolve(role: string): MediaRoleResolution {
    const binding = this.commands.roles[role]
    if (binding !== undefined) return { resolution: 'override', binding }
    if (this.native.has(role)) return { resolution: 'native' }
    if (this.own.has(role)) return { resolution: 'own-method' }
    return { resolution: 'absent' }
  }

  /** True when the role does something on this device, however it resolves. */
  reaches(role: string): boolean {
    return this.resolve(role).resolution !== 'absent'
  }

  /** `reaches`, or a power toggle that stands for `power_on` / `power_off`. */
  reachable(role: string): boolean {
    if (this.reaches(role)) return true
    return (role === 'power_on' || role === 'power_off') && this.power() === 'toggle'
  }

  /** The same device's native and own roles under another command map. */
  withCommands(commands: MediaCommandMap): MediaRoleView {
    return new MediaRoleView(commands, this.native, this.own)
  }

  /** How the player's power is pressed: the map's setting applied to what resolves. */
  power(): MediaPowerResolution {
    return decidePowerStyle(this.commands.power, {
      power: this.reaches('power'),
      on: this.reaches('power_on'),
      off: this.reaches('power_off'),
    })
  }

  /** Every role that does something: the overrides, then the native keys, then the own methods. */
  keys(): readonly string[] {
    return [...new Set([...Object.keys(this.commands.roles), ...this.native, ...this.own])]
  }

  describe(): MediaCommandsDescription {
    const customNames = new Map(
      this.commands.customButtons.map((button) => [`custom:${button.key}`, button.name]),
    )
    const roles = new Set<string>([
      ...REMOTE_KNOWN_ROLES.filter((role) => !isRemoteWidgetRole(role)),
      ...customNames.keys(),
      ...Object.keys(this.commands.roles),
    ])
    return {
      roles: [...roles].map((role) => ({
        role,
        resolution: this.resolve(role).resolution,
        label: labelOf(role, customNames),
      })),
      power: this.power(),
      sources: this.commands.sources,
    }
  }
}

function labelOf(role: string, customNames: ReadonlyMap<string, string>): string {
  const custom = customNames.get(role)
  if (custom !== undefined) return custom
  if (customKeyOfRole(role) !== null) return role
  const known = REMOTE_KNOWN_ROLES.find((entry) => entry === role)
  return known === undefined ? role : REMOTE_ROLE_VOCABULARY[known].label.en
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export class MediaRoleResolver {
  constructor(private readonly deps: MediaRoleResolverDeps) {}

  /** The device's roles, read once. A read that fails offers nothing from that source (logged). */
  async view(deviceId: number): Promise<MediaRoleView> {
    const commands = await this.deps.commands.read(deviceId)
    return new MediaRoleView(commands, await this.nativeOf(deviceId), await this.ownOf(deviceId))
  }

  /** THE resolver: override → native key → own method → absent. */
  async resolveMediaRole(deviceId: number, role: string): Promise<MediaRoleResolution> {
    return (await this.view(deviceId)).resolve(role)
  }

  private async nativeOf(deviceId: number): Promise<ReadonlySet<string>> {
    if (!this.deps.hasNative(deviceId)) return new Set()
    try {
      return new Set(await this.deps.nativeKeys(deviceId))
    } catch (err: unknown) {
      this.deps.logger.warn('media roles: the native keys of the player could not be read', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
      return new Set()
    }
  }

  private async ownOf(deviceId: number): Promise<ReadonlySet<string>> {
    if (!this.deps.hasNative(deviceId)) return new Set()
    try {
      return new Set(ownKeysOf(await this.deps.features(deviceId)))
    } catch (err: unknown) {
      this.deps.logger.warn('media roles: the features of the player could not be read', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
      return new Set()
    }
  }
}

/** The role a media-player COMMAND stands for, in the order tried; the one copy of that table. */
export function rolesOfCommand(command: string): readonly string[] {
  switch (command) {
    case 'play':
      return ['play', 'power_on']
    case 'stop':
      return ['stop', 'power_off']
    case 'pause':
      return ['pause']
    case 'next':
      return ['next']
    case 'previous':
      return ['previous']
    case 'setMute':
      return ['mute']
    case 'turnOn':
      return ['power_on']
    case 'turnOff':
      return ['power_off']
    case 'volumeUp':
      return ['volume_up']
    case 'volumeDown':
      return ['volume_down']
    case 'channelUp':
      return ['channel_up']
    case 'channelDown':
      return ['channel_down']
    default:
      return []
  }
}
