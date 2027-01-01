/**
 * The keys a remote-style tile draws: a set by the room it has, of which only those the layout of the
 * device has and the device answers. Pure.
 */
import type { GridSize } from './layout'

/** What a tile has room for, from no key to the arrows. */
export type QuickForm = 'none' | 'power' | 'row' | 'rockers' | 'pad'

export type ArrowRole = 'up' | 'down' | 'left' | 'right' | 'ok'

export interface Rocker {
  readonly up?: string
  readonly down?: string
}

export interface QuickKeySet {
  readonly power?: string
  readonly home?: string
  readonly volume: Rocker
  readonly channel: Rocker
  readonly arrows: readonly ArrowRole[]
}

const ARROWS: readonly ArrowRole[] = ['up', 'down', 'left', 'right', 'ok']

/** The keys that repeat while held, as on a remote: the hub refuses a hold of any other. */
const REPEATED: ReadonlySet<string> = new Set([
  'up',
  'down',
  'left',
  'right',
  'volume_up',
  'volume_down',
  'channel_up',
  'channel_down',
])

export const repeats = (role: string): boolean => REPEATED.has(role)

/** The largest set that fits the cells. */
export function quickFormOf({ w, h }: GridSize): QuickForm {
  if (w < 2) return 'none'
  if (h >= 2) return w >= 4 ? 'pad' : 'rockers'
  return w >= 4 ? 'row' : 'power'
}

/** The toggle where there is one, else the key of the pair that changes what the device is now. */
function powerOf(roles: ReadonlySet<string>, off: boolean): string | undefined {
  const order = off ? ['power', 'power_on', 'power_off'] : ['power', 'power_off', 'power_on']
  return order.find((role) => roles.has(role))
}

function rockerOf(roles: ReadonlySet<string>, up: string, down: string): Rocker {
  return { ...(roles.has(up) && { up }), ...(roles.has(down) && { down }) }
}

export function quickKeySet(
  form: QuickForm,
  roles: ReadonlySet<string>,
  off: boolean,
): QuickKeySet {
  const volumed = form === 'row' || form === 'rockers' || form === 'pad'
  const channelled = form === 'rockers' || form === 'pad'
  const powered = form === 'power' || form === 'row' || form === 'pad'
  const power = powered ? powerOf(roles, off) : undefined
  return {
    ...(power !== undefined && { power }),
    ...(form === 'pad' && roles.has('home') && { home: 'home' }),
    volume: volumed ? rockerOf(roles, 'volume_up', 'volume_down') : {},
    channel: channelled ? rockerOf(roles, 'channel_up', 'channel_down') : {},
    arrows: form === 'pad' ? ARROWS.filter((role) => roles.has(role)) : [],
  }
}

export const drawsKeys = ({ power, home, volume, channel, arrows }: QuickKeySet): boolean =>
  [power, home, volume.up, volume.down, channel.up, channel.down, arrows[0]].some(
    (key) => key !== undefined,
  )

/** The word of a key and of a rocker, under the words of the keys of each app. */
export const KEY_WORDS = {
  volume: 'volume',
  channel: 'channel',
  power: 'power',
  power_on: 'power',
  power_off: 'power',
  volume_up: 'volumeUp',
  volume_down: 'volumeDown',
  channel_up: 'channelUp',
  channel_down: 'channelDown',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  ok: 'ok',
  home: 'home',
} as const
