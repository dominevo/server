/** Details as `getDetail` answers them, for the specs and the screenshots. Invented devices. */
import type { DetailControl, DetailRow, DeviceDetail, DeviceTile } from '@dominevo/types'
import { action, lampOn, lockLocked, offline, text, tile } from './tiles'

const row = (id: string, over: Partial<DetailRow>): DetailRow => ({
  id,
  icon: 'gauge',
  label: null,
  status: null,
  pills: [],
  controls: [],
  ...over,
})

export const slider = (
  id: string,
  label: string,
  value: number | null,
  over: Partial<Extract<DetailControl, { readonly kind: 'slider' }>> = {},
): DetailControl => ({
  kind: 'slider',
  id,
  label: text(label),
  value,
  min: 0,
  max: 100,
  step: 1,
  unit: '%',
  ...over,
})

const press = (id: string, label: string, over: object = {}): DetailControl => ({
  kind: 'action',
  id,
  label: text(label),
  icon: 'play',
  emphasis: 'normal',
  confirm: null,
  ...over,
})

export const detailOf = (of: DeviceTile, over: Partial<DeviceDetail> = {}): DeviceDetail => ({
  tile: of,
  facts: [],
  badges: [],
  rows: [],
  ...over,
})

export const lampDetail = (deviceId: number, name = 'Lamp'): DeviceDetail =>
  detailOf(lampOn(deviceId, name), {
    facts: [{ id: 'level', icon: 'sun', text: text('60%'), tone: 'primary' }],
    badges: [{ id: 'link', icon: 'wifi', tone: 'success', value: 180, label: text('Good signal') }],
    rows: [
      row('brightness', {
        icon: 'sun',
        controls: [slider('light.brightness', 'Brightness', 60, { min: 1 })],
      }),
      row('effect', {
        icon: 'palette',
        controls: [
          {
            kind: 'picker',
            id: 'light.effect',
            label: text('Effect'),
            current: 'none',
            options: [
              { value: 'none', label: text('None') },
              { value: 'candle', label: text('Candle') },
            ],
          },
          { kind: 'toggle', id: 'light.adaptive', label: text('Follows the day'), on: false },
        ],
      }),
      row('energy', { icon: 'zap', label: text('Energy today'), status: text('0.4 kWh') }),
    ],
  })

/** What the hub answers to who may only look: the same device with nothing to press. */
export const lampViewOnly = (deviceId: number): DeviceDetail => {
  const { rows, facts, badges } = lampDetail(deviceId)
  return {
    tile: { ...lampOn(deviceId), primary: null, rowActions: [] },
    facts,
    badges,
    rows: rows.filter(({ controls }) => controls.length === 0),
  }
}

export const lockDetail = (deviceId: number): DeviceDetail =>
  detailOf(lockLocked(deviceId), {
    badges: [{ id: 'battery', icon: 'battery', tone: 'success', value: 80, label: text('80%') }],
    rows: [
      row('lock', {
        icon: 'lock',
        controls: [press('lock.unlock', 'Unlock', { icon: 'lock-open', confirm: 'unlock' })],
      }),
    ],
  })

export const garageDetail = (deviceId: number): DeviceDetail =>
  detailOf(
    tile(deviceId, {
      kind: 'cover',
      role: 'garage',
      icon: 'warehouse',
      name: 'Garage door',
      state: 'closed',
      stateText: text('Closed'),
      guarded: true,
    }),
    {
      rows: [
        row('cover', {
          icon: 'warehouse',
          controls: [
            press('cover.open', 'Open', { confirm: 'press' }),
            press('cover.stop', 'Stop'),
            slider('cover.position', 'Position', 0),
          ],
        }),
      ],
    },
  )

export const sirenDetail = (deviceId: number, on: boolean | null): DeviceDetail =>
  detailOf(tile(deviceId, { kind: 'siren', role: 'siren', icon: 'siren', name: 'Siren' }), {
    rows: [
      row('switch', {
        icon: 'siren',
        controls: [{ kind: 'toggle', id: 'switch.power', label: text('Siren'), on }],
      }),
    ],
  })

/** The panel names no question of its own for the way out, exactly as the hub sends it. */
export const alarmDetail = (deviceId: number): DeviceDetail =>
  detailOf(
    tile(deviceId, {
      kind: 'alarm',
      role: 'alarm',
      icon: 'shield-check',
      name: 'House alarm',
      state: 'armed_away',
      stateText: text('Armed away'),
      primary: action('disarm', 'Disarm', { confirm: 'disarm' }),
    }),
    {
      rows: [
        row('alarm', {
          icon: 'shield-check',
          controls: [press('alarm.disarm', 'Disarm', { emphasis: 'primary' })],
        }),
      ],
    },
  )

/** It cannot be reached: what it last said is still there. */
export const offlineDetail = (deviceId: number): DeviceDetail =>
  detailOf(offline(deviceId), {
    rows: [
      row('speed', { icon: 'fan', controls: [slider('fan.speed', 'Speed', 25, { step: 25 })] }),
    ],
  })

export const updateDetail = (deviceId: number): DeviceDetail =>
  detailOf(tile(deviceId, { name: 'Router', primary: action('turnOn', 'Turn on') }), {
    rows: [
      row('update', {
        icon: 'download',
        label: text('Update'),
        controls: [press('update.install', 'Install', { confirm: 'install' })],
      }),
    ],
  })
