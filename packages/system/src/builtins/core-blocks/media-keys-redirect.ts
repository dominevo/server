/**
 * The keys of a media player, answered at DISPATCH (planning#1315, #1340): every
 * caller (an exporter, an automation, the viewer) asks the media player and
 * never the remote, and a native driver never computes the merge.
 *
 * Both methods ask the ONE resolver (`media-roles.ts`), the same one
 * `remote.sendCommand` presses through:
 *
 * - `listKeys` = every role that resolves: the operator's overrides, the keys of
 *   the native status, the methods the player has of its own.
 * - `sendKey`: an override is pressed through the remote's binding (it has
 *   precedence, D963); a key the native driver lists runs on the driver
 *   (`not-redirected`); an own-method key is performed through the player's own
 *   methods; a role nothing answers is `refused` / `unsupported-key`, logged
 *   with the device.
 */
import {
  type DeviceCall,
  type DeviceCallAnswer,
  type DeviceCallRedirect,
  type IScopedLogger,
  type MediaPlayerKeyResult,
  REMOTE_MAX_REPEAT,
} from '@dominevo/types'
import type { MediaRoleResolver } from './media-roles.js'
import type { RemoteService } from './remote-service.js'

const MEDIA_PLAYER = 'media-player'

export interface MediaKeysRedirectDeps {
  readonly remote: Pick<RemoteService, 'pressKey'>
  readonly roles: Pick<MediaRoleResolver, 'view'>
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
  const listKeys = async (call: DeviceCall): Promise<DeviceCallAnswer> => {
    const view = await deps.roles.view(call.deviceId)
    return { kind: 'redirected', result: [...view.keys()] }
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
    let pressed: Awaited<ReturnType<RemoteService['pressKey']>>
    try {
      pressed = await deps.remote.pressKey(call.deviceId, key, repeatOf(call.args))
    } catch (err) {
      return refused(
        call.deviceId,
        key,
        'action-failed',
        err instanceof Error ? err.message : String(err),
      )
    }
    if (pressed.kind === 'native') return { kind: 'not-redirected' }
    if (pressed.kind === 'absent') return refused(call.deviceId, key, 'unsupported-key')
    const { result } = pressed
    if (result.status === 'sent') {
      return { kind: 'redirected', result: { status: 'sent', sends: result.sends } }
    }
    // A power key the device already answers to: the call succeeded, nothing was pressed.
    if (result.status === 'skipped') {
      return { kind: 'redirected', result: { status: 'sent', sends: 1 } }
    }
    return refused(call.deviceId, key, 'action-failed', result.detail ?? result.reason)
  }

  return {
    covers: (capName, method) =>
      capName === MEDIA_PLAYER && (method === 'listKeys' || method === 'sendKey'),
    attempt: (call) => (call.method === 'listKeys' ? listKeys(call) : sendKey(call)),
  }
}
