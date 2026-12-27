/** Device tiles as the hub sends them, for the specs and the screenshots. Invented devices. */
import {
  type DeviceTile,
  LEVEL_ACTION_ICONS,
  type TileAction,
  type TileActionId,
  type TileRowAction,
  type TileRowPart,
  type TileText,
  type TileValueActionId,
} from '@dominevo/types'

export const text = (words: string): TileText => ({
  key: 'vocab:hero.value',
  params: { value: words },
  text: words,
})

export const action = (
  id: TileActionId,
  label: string,
  over: Partial<TileAction> = {},
): TileAction => ({
  id,
  label: text(label),
  confirm: null,
  needsInput: false,
  local: false,
  ...over,
})

export const rowAction = (id: TileActionId, label: string): TileRowAction => ({
  command: { via: 'run', action: id },
  label: text(label),
  icon: LEVEL_ACTION_ICONS[id],
  confirm: null,
  needsInput: false,
})

export const button = (id: TileActionId, label: string): TileRowPart => ({
  type: 'action',
  ...rowAction(id, label),
})

export const stepper = (
  id: TileValueActionId,
  value: number | null,
  unit: string,
  step: number,
  range: { readonly min: number; readonly max: number },
): TileRowPart => ({
  type: 'stepper',
  command: { via: 'run', action: id },
  value,
  ...range,
  step,
  unit,
  minus: { label: text('Less'), icon: 'minus' },
  plus: { label: text('More'), icon: 'plus' },
})

const controlAction = (
  id: string,
  label: string,
  icon: TileRowAction['icon'],
  operand?: 'on' | 'off',
): TileRowAction => ({
  command: { via: 'control', control: id, ...(operand && { operand }) },
  label: text(label),
  icon,
  confirm: null,
  needsInput: false,
})

/** A control of the detail the hub runs by its name: it has no action id. */
const control = (id: string, label: string, icon: TileRowAction['icon']): TileRowPart => ({
  type: 'action',
  ...controlAction(id, label, icon),
})

type SwitchIcons = readonly [on: TileRowAction['icon'], off: TileRowAction['icon']]

/** A switch of the detail beside the actions; `on` is null while nobody reported it. */
export const toggle = (
  id: string,
  on: boolean | null,
  [turnOn, turnOff]: readonly [string, string],
  [iconOn, iconOff]: SwitchIcons,
): TileRowPart => ({
  type: 'toggle',
  on,
  turnOn: controlAction(id, turnOn, iconOn, 'on'),
  turnOff: controlAction(id, turnOff, iconOff, 'off'),
})

export const tile = (deviceId: number, over: Partial<DeviceTile>): DeviceTile => ({
  v: 1,
  ref: { kind: 'device', deviceId },
  authority: deviceId,
  kind: 'switch',
  role: 'plug',
  shape: 'square',
  state: 'off',
  tone: 'muted',
  animation: 'none',
  glyph: 'switch.plug',
  icon: 'plug',
  iconOverridden: false,
  name: `Device ${deviceId}`,
  stateText: text('Off'),
  value: null,
  stateAssumed: false,
  primary: null,
  primaryGated: false,
  lit: false,
  secondary: [],
  guarded: false,
  talk: false,
  at: 0,
  ...over,
})

export const level = (value: number | null): TileRowPart =>
  stepper('setLevel', value, '%', 10, { min: 0, max: 100 })

const player = (deviceId: number, name: string, over: Partial<DeviceTile>): DeviceTile =>
  tile(deviceId, {
    kind: 'media',
    role: 'media',
    glyph: 'media.media',
    icon: 'tv',
    accent: 'media',
    name,
    remote: true,
    ...over,
  })

/** A player that is off can only be turned on: no volume. */
export const playerOff = (deviceId: number, name = 'TV'): DeviceTile =>
  player(deviceId, name, {
    primary: action('turnOn', 'Turn on'),
    rowActions: [{ id: 'turnOn', parts: [button('turnOn', 'Turn on')] }],
  })

/** A player that is on: the volume with its mute, then pause, then the tracks; no power. */
export const playerPlaying = (deviceId: number, name = 'TV'): DeviceTile =>
  player(deviceId, name, {
    state: 'playing',
    tone: 'primary',
    lit: true,
    stateText: text('Running'),
    primary: action('pause', 'Pause'),
    rowActions: [
      { id: 'setLevel', parts: [level(30), control('volume.mute', 'Mute', 'volume-x')] },
      { id: 'play', parts: [button('pause', 'Pause')] },
      {
        id: 'skip',
        parts: [
          control('playback.previous', 'Previous', 'skip-back'),
          control('playback.next', 'Next', 'skip-forward'),
        ],
      },
    ],
  })

/** The same player where the hub knows its mute as a switch, or has it as one and does not know. */
export function playerWithMute(deviceId: number, on: boolean | null, name = 'TV'): DeviceTile {
  const playing = playerPlaying(deviceId, name)
  const mute = toggle('volume.mute', on, ['Mute', 'Unmute'], ['volume-x', 'volume-2'])
  return {
    ...playing,
    rowActions: playing.rowActions?.map((unit) =>
      unit.id === 'setLevel' ? { ...unit, parts: [level(30), mute] } : unit,
    ),
  }
}

export const lampOn = (deviceId: number, name = 'Lamp'): DeviceTile =>
  tile(deviceId, {
    kind: 'light',
    role: 'light',
    state: 'on',
    tone: 'primary',
    lit: true,
    glyph: 'light.light',
    icon: 'lightbulb',
    name,
    stateText: text('On'),
    value: text('60%'),
    primary: action('turnOff', 'Turn off'),
    rowActions: [
      { id: 'turnOn', parts: [button('turnOff', 'Turn off')] },
      { id: 'setLevel', parts: [level(60)] },
    ],
  })

export const lampOff = (deviceId: number, name = 'Lamp'): DeviceTile =>
  tile(deviceId, {
    kind: 'light',
    role: 'light',
    glyph: 'light.light',
    icon: 'lightbulb',
    name,
    primary: action('turnOn', 'Turn on'),
    rowActions: [{ id: 'turnOn', parts: [button('turnOn', 'Turn on')] }],
  })

/** Nobody knows whether it is locked: both directions are offered. */
export const lockUnknown = (deviceId: number, name = 'Front door'): DeviceTile =>
  tile(deviceId, {
    kind: 'lock',
    role: 'lock',
    state: 'unknown',
    glyph: 'lock.lock',
    icon: 'lock',
    name,
    stateText: text('—'),
    pair: [action('lock', 'Lock'), action('unlock', 'Unlock', { confirm: 'unlock' })],
    guarded: true,
  })

export const lockLocked = (deviceId: number, name = 'Front door'): DeviceTile =>
  tile(deviceId, {
    kind: 'lock',
    role: 'lock',
    state: 'locked',
    tone: 'success',
    lit: true,
    glyph: 'lock.lock',
    icon: 'lock',
    name,
    stateText: text('Locked'),
    primary: action('unlock', 'Unlock', { confirm: 'unlock' }),
    rowActions: [
      {
        id: 'lock',
        parts: [{ type: 'action', ...rowAction('unlock', 'Unlock'), confirm: 'unlock' }],
      },
    ],
    guarded: true,
  })

export const offline = (deviceId: number, name = 'Fan'): DeviceTile =>
  tile(deviceId, {
    kind: 'fan',
    role: 'fan',
    state: 'offline',
    glyph: 'fan.fan',
    icon: 'wifi-off',
    name,
    stateText: text('Not reachable'),
  })

export const camera = (deviceId: number, name = 'Entrance'): DeviceTile =>
  tile(deviceId, {
    kind: 'camera',
    role: 'camera',
    accent: 'media',
    state: 'idle',
    glyph: 'camera.camera',
    icon: 'video',
    name,
    stateText: text('Online'),
    primary: action('snapshot', 'Take a picture', { local: true }),
  })

export const scene = (
  deviceId: number,
  name = 'Good night',
  icon: DeviceTile['icon'] = 'moon',
): DeviceTile =>
  tile(deviceId, {
    kind: 'action',
    role: 'scene',
    state: 'ready',
    tone: 'info',
    glyph: 'action.scene',
    icon,
    name,
    stateText: text('Ready'),
    primary: action('run', 'Run'),
    rowActions: [{ id: 'run', parts: [button('run', 'Run')] }],
  })

export const reading = (
  deviceId: number,
  role: 'temperature' | 'humidity' | 'power',
  name: string,
  value: string,
): DeviceTile =>
  tile(deviceId, {
    kind: 'sensor-measurement',
    role,
    state: 'normal',
    tone: 'info',
    glyph: 'sensor-measurement.humidity',
    icon: role === 'humidity' ? 'droplets' : 'thermometer',
    name,
    stateText: text(value),
  })
