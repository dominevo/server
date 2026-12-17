/**
 * HomeKit's `RemoteKey` values, translated to the key vocabulary of the media
 * player (`listKeys` / `sendKey`). The vocabulary IS the remote role
 * vocabulary; this is the only place HomeKit's numbers meet it.
 */
import { Characteristic } from '@homebridge/hap-nodejs'

type Key = number

const DIRECT: ReadonlyMap<Key, string> = new Map([
  [Characteristic.RemoteKey.REWIND, 'rewind'],
  [Characteristic.RemoteKey.FAST_FORWARD, 'fast_forward'],
  [Characteristic.RemoteKey.NEXT_TRACK, 'next'],
  [Characteristic.RemoteKey.PREVIOUS_TRACK, 'previous'],
  [Characteristic.RemoteKey.ARROW_UP, 'up'],
  [Characteristic.RemoteKey.ARROW_DOWN, 'down'],
  [Characteristic.RemoteKey.ARROW_LEFT, 'left'],
  [Characteristic.RemoteKey.ARROW_RIGHT, 'right'],
  [Characteristic.RemoteKey.SELECT, 'ok'],
  [Characteristic.RemoteKey.BACK, 'back'],
  [Characteristic.RemoteKey.EXIT, 'exit'],
  [Characteristic.RemoteKey.INFORMATION, 'info'],
])

/**
 * The role a HomeKit key presses, or `null` when the player lists none for it.
 *
 * PLAY_PAUSE is the one key that has two answers: the toggle when the player
 * lists it, else `pause` while it plays and `play` otherwise (the one that
 * fits the reported state first, the other when only that one is listed).
 */
export function roleForRemoteKey(
  key: Key,
  listed: readonly string[],
  playerState: string | null,
): string | null {
  const has = (role: string): boolean => listed.includes(role)
  if (key === Characteristic.RemoteKey.PLAY_PAUSE) {
    if (has('play_pause')) return 'play_pause'
    const order = playerState === 'playing' ? ['pause', 'play'] : ['play', 'pause']
    return order.find(has) ?? null
  }
  const role = DIRECT.get(key)
  return role !== undefined && has(role) ? role : null
}
