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
 * - `sendKey`: a role the remote binds is pressed through the remote, even when
 *   the native also lists it (the remote has precedence, D963); an unbound role
 *   the native lists runs on the native (`not-redirected`); a role neither
 *   offers is `refused` / `unsupported-key`, logged with the device.
 */
import {
  type DeviceCall,
  type DeviceCallAnswer,
  type DeviceCallRedirect,
  type IScopedLogger,
  type MediaPlayerKeyResult,
  REMOTE_MAX_REPEAT,
} from '@dominevo/types'
import type { RemoteService } from './remote-service.js'

const MEDIA_PLAYER = 'media-player'

export interface MediaKeysRedirectDeps {
  /** The remote, absent when it does not run on this node: the native keys alone answer. */
  readonly remote?: Pick<RemoteService, 'listCommands' | 'sendCommand'>
  /** Whether a driver's native media-player cap READS the device. */
  readonly hasNative: (deviceId: number) => boolean
  /** The `keys` of the native status; called only when `hasNative` says there is one. */
  readonly nativeKeys: (deviceId: number) => Promise<readonly string[]>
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

  const listKeys = async (call: DeviceCall): Promise<DeviceCallAnswer> => {
    const keys = new Set([...(await boundRoles(call.deviceId)), ...(await native(call.deviceId))])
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
    return refused(call.deviceId, key, 'unsupported-key')
  }

  return {
    covers: (capName, method) =>
      capName === MEDIA_PLAYER && (method === 'listKeys' || method === 'sendKey'),
    attempt: (call) => (call.method === 'listKeys' ? listKeys(call) : sendKey(call)),
  }
}
