/**
 * The keys of a media player, answered at DISPATCH (planning#1315): the one
 * place where the remote's bound roles and a driver's native keys meet, so
 * every caller (an exporter, an automation, the viewer) asks the media player
 * and never the remote, and a native driver never computes the merge.
 *
 * - `listKeys` = the roles the remote binds ∪ the `keys` of the native status.
 *   The native status is read ONLY when a driver's native cap reads the device
 *   (`hasNative`), and that read is not redirected (`getStatus` of a device with
 *   a native is `not-redirected`), so there is no loop.
 * - A player a driver reads ALSO answers the keys its own methods cover, derived
 *   from its features (`ownKeysOf`): a player with no remote (a speaker, a
 *   media-server device) still presses play, pause, next, volume. Never listed
 *   for a device only a remote drives: there the remote's roles are the truth.
 * - `sendKey`: a role the remote binds is pressed through the remote, even when
 *   the native also lists it (the remote has precedence, D963); an unbound role
 *   the native lists runs on the native (`not-redirected`); an unbound role the
 *   player's own methods cover is performed through them; a role none offers is
 *   `refused` / `unsupported-key`, logged with the device.
 */
import {
  DeviceFeature,
  type DeviceCall,
  type DeviceCallAnswer,
  type DeviceCallRedirect,
  type IScopedLogger,
  type MediaPlayerKeyResult,
  REMOTE_MAX_REPEAT,
} from '@dominevo/types'
import type { RemoteService } from './remote-service.js'

const MEDIA_PLAYER = 'media-player'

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

export interface MediaKeysRedirectDeps {
  /** The remote, absent when it does not run on this node: the native keys alone answer. */
  readonly remote?: Pick<RemoteService, 'listCommands' | 'sendCommand'>
  /** Whether a driver's native media-player cap READS the device. */
  readonly hasNative: (deviceId: number) => boolean
  /** The `keys` of the native status; called only when `hasNative` says there is one. */
  readonly nativeKeys: (deviceId: number) => Promise<readonly string[]>
  /** The device's features (read only for a player a driver reads). */
  readonly features: (deviceId: number) => Promise<ReadonlySet<string>>
  /** The reported state a toggle key (play_pause, mute) needs. */
  readonly reading: (deviceId: number) => Promise<OwnKeyReading | null>
  /** Run one of the player's own methods. */
  readonly perform: (deviceId: number, action: OwnKeyAction) => Promise<void>
  readonly logger: IScopedLogger
}

function field(args: unknown, key: string): unknown {
  return args !== null && typeof args === 'object' ? Reflect.get(args, key) : undefined
}

function repeatOf(args: unknown): number {
  const raw = field(args, 'repeat')
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) return 1
  return Math.min(raw, REMOTE_MAX_REPEAT)
}

export function mediaKeysRedirect(deps: MediaKeysRedirectDeps): DeviceCallRedirect {
  /** A remote that throws answers no roles (logged), so the native keys still answer. */
  const boundRoles = async (deviceId: number): Promise<readonly string[]> => {
    if (deps.remote === undefined) return []
    try {
      return (await deps.remote.listCommands({ deviceId })).commands.map((command) => command.role)
    } catch (err) {
      deps.logger.warn('media keys: the remote could not list its commands', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return []
    }
  }

  const native = async (deviceId: number): Promise<readonly string[]> =>
    deps.hasNative(deviceId) ? deps.nativeKeys(deviceId) : []

  /** The keys the player's own methods cover; a failed feature read offers none (logged). */
  const own = async (deviceId: number): Promise<readonly string[]> => {
    if (!deps.hasNative(deviceId)) return []
    try {
      return ownKeysOf(await deps.features(deviceId))
    } catch (err) {
      deps.logger.warn('media keys: the features of the player could not be read', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return []
    }
  }

  const listKeys = async (call: DeviceCall): Promise<DeviceCallAnswer> => {
    const keys = new Set([
      ...(await boundRoles(call.deviceId)),
      ...(await native(call.deviceId)),
      ...(await own(call.deviceId)),
    ])
    return { kind: 'redirected', result: [...keys] }
  }

  const refused = (
    deviceId: number,
    key: string,
    reason: 'unsupported-key' | 'action-failed',
    detail?: string,
  ): DeviceCallAnswer => {
    deps.logger.warn('media keys: a key was refused', {
      tags: { deviceId },
      meta: { key, reason, detail },
    })
    const result: MediaPlayerKeyResult = {
      status: 'refused',
      reason,
      ...(detail === undefined ? {} : { detail }),
    }
    return { kind: 'redirected', result }
  }

  const sendKey = async (call: DeviceCall): Promise<DeviceCallAnswer> => {
    const key = field(call.args, 'key')
    if (typeof key !== 'string') return { kind: 'not-redirected' }
    if (deps.remote !== undefined && (await boundRoles(call.deviceId)).includes(key)) {
      let sent: Awaited<ReturnType<RemoteService['sendCommand']>>
      try {
        sent = await deps.remote.sendCommand({
          deviceId: call.deviceId,
          role: key,
          repeat: repeatOf(call.args),
        })
      } catch (err) {
        return refused(
          call.deviceId,
          key,
          'action-failed',
          err instanceof Error ? err.message : String(err),
        )
      }
      if (sent.status === 'sent') {
        return { kind: 'redirected', result: { status: 'sent', sends: sent.sends } }
      }
      // A power key the device already answers to: the call succeeded, nothing was pressed.
      if (sent.status === 'skipped') {
        return { kind: 'redirected', result: { status: 'sent', sends: 1 } }
      }
      return refused(call.deviceId, key, 'action-failed', sent.detail ?? sent.reason)
    }
    if ((await native(call.deviceId)).includes(key)) return { kind: 'not-redirected' }
    if ((await own(call.deviceId)).includes(key)) {
      const repeat = repeatOf(call.args)
      try {
        const action = ownKeyAction(key, repeat, await deps.reading(call.deviceId))
        if (action === null) return refused(call.deviceId, key, 'unsupported-key')
        await deps.perform(call.deviceId, action)
        return { kind: 'redirected', result: { status: 'sent', sends: 1 } }
      } catch (err) {
        return refused(
          call.deviceId,
          key,
          'action-failed',
          err instanceof Error ? err.message : String(err),
        )
      }
    }
    return refused(call.deviceId, key, 'unsupported-key')
  }

  return {
    covers: (capName, method) =>
      capName === MEDIA_PLAYER && (method === 'listKeys' || method === 'sendKey'),
    attempt: (call) => (call.method === 'listKeys' ? listKeys(call) : sendKey(call)),
  }
}
