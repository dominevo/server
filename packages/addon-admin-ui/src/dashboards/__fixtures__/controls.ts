/** Devices that have a large control, as the hub sends their tiles. Invented devices. */
import type {
  DetailControl,
  DetailRow,
  DeviceDetail,
  DeviceTile,
  TileSecondary,
} from '@dominevo/types'
import { detailOf, slider } from './details'
import {
  action,
  button,
  lampOff,
  lampOn,
  level,
  rowAction,
  stepper,
  text,
  tile,
  toggle,
} from './tiles'

const levelOf = (value: number | null): TileSecondary => ({
  type: 'level',
  value,
  step: 1,
  unit: '%',
})

/** A light keeps its brightness on offer also while it is off. */
export const dimmerOn = (deviceId: number, name = 'Lamp'): DeviceTile => ({
  ...lampOn(deviceId, name),
  secondary: [levelOf(60)],
})
export const dimmerOff = (deviceId: number, name = 'Lamp'): DeviceTile => ({
  ...lampOff(deviceId, name),
  secondary: [levelOf(0)],
  rowActions: [
    { id: 'turnOn', parts: [button('turnOn', 'Turn on')] },
    { id: 'setLevel', parts: [level(0)] },
  ],
})

const MOVES = {
  id: 'open',
  keep: true as const,
  parts: [button('open', 'Open'), button('stop', 'Stop'), button('close', 'Close')],
}

export const blind = (deviceId: number, position = 60, name = 'Blind'): DeviceTile =>
  tile(deviceId, {
    kind: 'cover',
    role: 'blind',
    accent: 'cover',
    state: 'open',
    tone: 'info',
    lit: true,
    icon: 'blinds',
    name,
    stateText: text(`${position}% open`),
    primary: action('close', 'Close'),
    rowActions: [MOVES],
    secondary: [{ type: 'position', value: position, canStop: true, openValue: 100 }],
  })

/** Its two movements ask first. */
export const garage = (deviceId: number, name = 'Garage door'): DeviceTile =>
  tile(deviceId, {
    kind: 'cover',
    role: 'garage',
    accent: 'cover',
    state: 'closed',
    tone: 'success',
    icon: 'warehouse',
    name,
    guarded: true,
    stateText: text('Closed'),
    primary: action('open', 'Open', { confirm: 'garage-open' }),
    rowActions: [
      {
        id: 'open',
        keep: true,
        parts: [
          { type: 'action', ...rowAction('open', 'Open'), confirm: 'garage-open' },
          button('stop', 'Stop'),
          { type: 'action', ...rowAction('close', 'Close'), confirm: 'garage-close' },
        ],
      },
    ],
    secondary: [{ type: 'position', value: 0, canStop: true, openValue: 100 }],
  })

const MODES: Extract<TileSecondary, { readonly type: 'modes' }> = {
  type: 'modes',
  current: 'heat',
  options: [
    { value: 'off', label: text('Off') },
    { value: 'heat', label: text('Heat') },
    { value: 'cool', label: text('Cool') },
    { value: 'auto', label: text('Auto') },
  ],
}

export type Thermostat = 'heating' | 'waiting' | 'off'

export function thermostat(deviceId: number, doing: Thermostat, name = 'Climate'): DeviceTile {
  const off = doing === 'off'
  const current = doing === 'heating' ? 19.5 : 21.4
  const modes = off ? { ...MODES, current: 'off' } : MODES
  return tile(deviceId, {
    kind: 'climate',
    role: 'climate',
    accent: 'climate',
    state: off ? 'off' : doing === 'heating' ? 'heating' : 'idle',
    tone: off ? 'muted' : 'heat',
    lit: doing === 'heating',
    icon: 'thermometer',
    name,
    stateText: text(off ? 'Off' : doing === 'heating' ? 'Heating' : 'Heat'),
    value: text(`${current}°`),
    primary: off ? action('turnOn', 'Turn on') : action('turnOff', 'Turn off'),
    thermal: { current, target: 21, targetRange: null, unit: '°C' },
    // The hub offers the same three when it is off: its target and its modes can be set before.
    rowActions: [
      { id: 'turnOn', parts: [off ? button('turnOn', 'Turn on') : button('turnOff', 'Turn off')] },
      { id: 'setSetpoint', parts: [stepper('setSetpoint', 21, '°C', 0.5, { min: 5, max: 30 })] },
      {
        id: 'setMode',
        parts: [
          {
            type: 'choice',
            command: { via: 'run', action: 'setMode' },
            label: text('Mode'),
            icon: 'thermometer',
            current: modes.current,
            options: modes.options,
          },
        ],
      },
    ],
    secondary: [{ type: 'setpoint', value: 21, unit: '°C', min: 5, max: 30, step: 0.5 }, modes],
  })
}

export const fanOn = (deviceId: number, name = 'Fan'): DeviceTile =>
  tile(deviceId, {
    kind: 'fan',
    role: 'fan',
    accent: 'climate',
    state: 'on',
    tone: 'info',
    lit: true,
    icon: 'fan',
    name,
    stateText: text('On'),
    value: text('67%'),
    primary: action('turnOff', 'Turn off'),
    rowActions: [
      { id: 'turnOn', parts: [button('turnOff', 'Turn off')] },
      { id: 'setSpeed', parts: [stepper('setSpeed', 67, '%', 10, { min: 0, max: 100 })] },
      {
        id: 'oscillation',
        parts: [
          toggle(
            'fan.oscillating',
            true,
            ['Oscillate', 'Stop oscillating'],
            ['move-horizontal', 'move-horizontal'],
          ),
        ],
      },
    ],
    secondary: [{ type: 'speed', value: 67, steps: null, unit: '%' }],
  })

export const vacuum = (deviceId: number, name = 'Vacuum'): DeviceTile =>
  tile(deviceId, {
    kind: 'vacuum',
    role: 'vacuum',
    accent: 'robot',
    state: 'cleaning',
    tone: 'info',
    lit: true,
    icon: 'bot',
    name,
    stateText: text('Cleaning'),
    primary: action('pause', 'Pause'),
    rowActions: [
      { id: 'start', keep: true, parts: [button('pause', 'Pause'), button('dock', 'Dock')] },
    ],
  })

const arm = (value: string, label: string) => ({ value, label: text(label) })

const alarm = (deviceId: number, over: Partial<DeviceTile>): DeviceTile =>
  tile(deviceId, {
    kind: 'alarm',
    role: 'alarm',
    accent: 'safety',
    icon: 'shield-check',
    name: 'Alarm',
    guarded: true,
    ...over,
  })

/** An armed panel offers one thing: to be disarmed. */
export const alarmHome = (deviceId: number): DeviceTile =>
  alarm(deviceId, {
    state: 'armed_home',
    tone: 'success',
    lit: true,
    stateText: text('Armed home'),
    primary: action('disarm', 'Disarm', { confirm: 'disarm' }),
    rowActions: [
      {
        id: 'disarm',
        parts: [{ type: 'action', ...rowAction('disarm', 'Disarm'), confirm: 'disarm' }],
      },
    ],
    secondary: [{ type: 'modes', current: 'home', options: [arm('disarmed', 'Disarm')] }],
  })

export const alarmOff = (deviceId: number): DeviceTile =>
  alarm(deviceId, {
    state: 'disarmed',
    stateText: text('Disarmed'),
    primary: action('armAway', 'Arm away'),
    rowActions: [
      { id: 'armAway', parts: [button('armAway', 'Arm away')] },
      { id: 'armHome', parts: [button('armHome', 'Arm home')] },
      { id: 'armNight', parts: [button('armNight', 'Arm night')] },
    ],
    secondary: [
      {
        type: 'modes',
        current: 'disarmed',
        options: [arm('home', 'Arm home'), arm('away', 'Arm away'), arm('night', 'Arm night')],
      },
    ],
  })

/** The tile knows no such mode: it says "away", and the words of its state say what is true. */
export const alarmVacation = (deviceId: number): DeviceTile => ({
  ...alarmHome(deviceId),
  state: 'armed_away',
  stateText: text('Armed vacation'),
  secondary: [{ type: 'modes', current: 'away', options: [arm('disarmed', 'Disarm')] }],
})

/** Its code is typed in its own card: the hub offers nothing beside the main action. */
export const alarmWithCode = (deviceId: number): DeviceTile =>
  alarm(deviceId, {
    state: 'disarmed',
    stateText: text('Disarmed'),
    primary: action('armAway', 'Arm away', { needsInput: true }),
  })

/** What the panel itself reports, with the modes it is not offering now. */
export const ALARM_STATUS = {
  state: 'armed_home',
  availableModes: ['home', 'away', 'night'],
  codeRequired: false,
  lastChangedAt: 0,
}
export const VACATION_STATUS = {
  ...ALARM_STATUS,
  state: 'armed_vacation',
  availableModes: ['home', 'away', 'night', 'vacation', 'custom_bypass'],
}

/** A cover as a player reports it, without a request for one. */
const COVER = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#c2770c"/><stop offset=".5" stop-color="#8b7fe8"/><stop offset="1" stop-color="#d9466f"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/></svg>', // ui-check-ok: a picture, not a surface
)}`

export const PLAYER_STATUS = {
  state: 'playing',
  volumeLevel: 30,
  isMuted: false,
  source: 'Music',
  availableSources: [],
  currentMedia: {
    title: 'Evening song',
    type: 'music',
    artist: 'The Artist',
    imageUrl: COVER,
  },
  position: null,
  duration: null,
  shuffle: null,
  repeat: null,
  lastChangedAt: 0,
}

const row = (id: string, icon: DetailRow['icon'], controls: readonly DetailControl[]) => ({
  id,
  icon,
  label: null,
  status: null,
  pills: [],
  controls,
})

const colour = (id: string, label: string): DetailControl => ({
  kind: 'action',
  id,
  label: text(label),
  icon: 'palette',
  emphasis: 'normal',
  confirm: null,
})

export const colourDetail = (deviceId: number): DeviceDetail =>
  detailOf(dimmerOn(deviceId), {
    rows: [
      row('brightness', 'sun-dim', [slider('brightness.level', 'Brightness', 60)]),
      row('color', 'palette', [colour('color.warm', 'Warm'), colour('color.red', 'Red')]),
    ],
  })

export const fanDetail = (deviceId: number): DeviceDetail =>
  detailOf(fanOn(deviceId), {
    rows: [
      row('fan', 'fan', [
        slider('fan.speed', 'Speed', 67, { step: 100 / 3 }),
        {
          kind: 'picker',
          id: 'fan.direction',
          label: text('Direction'),
          current: 'forward',
          options: [
            { value: 'forward', label: text('forward') },
            { value: 'reverse', label: text('reverse') },
          ],
        },
      ]),
    ],
  })

/** Silent: it asks before it sounds. */
export const siren = (deviceId: number): DeviceTile =>
  tile(deviceId, {
    kind: 'siren',
    role: 'siren',
    state: 'silent',
    icon: 'siren',
    name: 'Siren',
    stateText: text('Silent'),
    primary: action('sound', 'Sound', { confirm: 'siren' }),
    rowActions: [
      {
        id: 'sound',
        parts: [{ type: 'action', ...rowAction('sound', 'Sound'), confirm: 'siren' }],
      },
    ],
  })

export const BATTERY_STATUS = {
  level: 12,
  charging: 'none',
  sleeping: false,
  lastUpdated: 1,
}
