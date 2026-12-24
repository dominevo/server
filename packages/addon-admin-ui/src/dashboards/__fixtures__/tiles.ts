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

/** The mute of a player: a switch the hub addresses by the name of its control. */
export const mute = (on: boolean): TileRowPart => ({
  type: 'toggle',
  on,
  turnOn: {
    command: { via: 'control', control: 'volume.mute', operand: 'on' },
    label: text('Mute'),
    icon: 'volume-x',
    confirm: null,
    needsInput: false,
  },
  turnOff: {
    command: { via: 'control', control: 'volume.mute', operand: 'off' },
    label: text('Unmute'),
    icon: 'volume-x',
    confirm: null,
    needsInput: false,
  },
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
    state: 'online',
    tone: 'info',
    glyph: 'camera.camera',
    icon: 'camera',
    name,
    stateText: text('Online'),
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
