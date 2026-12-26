/** What a device's page is told beyond its rows, and what is left out when nobody answered (planning#1422). */
import { describe, expect, it } from 'vitest'
import { SWITCH_DEFAULT_OPTIONS } from '../../../capabilities/switch.cap.js'
import { DeviceFeature, DeviceRole, DeviceType } from '../../device-type.js'
import type { HeroModelInput } from '../build-hero-model.js'
import { buildWire, NOW } from './hero-test-kit.js'

const page = (type: string, part: Partial<HeroModelInput>, role: string | null = null) =>
  buildWire({
    device: { id: 7, type, role, name: 'Dev', online: true },
    caps: Object.keys(part.slices ?? {}),
    features: [],
    slices: {},
    now: NOW,
    remoteCommands: 0,
    access: { canActuate: true },
    ...part,
  })
const on = { on: true, lastChangedAt: 5 }

describe('hero page parts', () => {
  it('a switch says since when, and whether it can restart itself: yes, no, or not told', () => {
    const cycles = page(DeviceType.Switch, {
      slices: { switch: on },
      switchOptions: { ...SWITCH_DEFAULT_OPTIONS, supportsPowerCycle: true },
    })
    expect(cycles.page).toMatchObject({
      since: 5,
      powerCycle: { confirm: 'press', call: { cap: 'switch', method: 'powerCycle' } },
    })
    const plain = page(DeviceType.Switch, {
      slices: { switch: on },
      switchOptions: SWITCH_DEFAULT_OPTIONS,
    })
    expect(plain.page?.powerCycle).toBeNull()
    expect(page(DeviceType.Switch, { slices: { switch: on } }).page).not.toHaveProperty(
      'powerCycle',
    )
  })

  it('an unknown power has no since', () => {
    const model = page(DeviceType.Switch, { slices: { switch: { on: null, lastChangedAt: 5 } } })
    expect(model.page).toBeUndefined()
  })

  it('a control says since when it holds its value', () => {
    const value = {
      kind: 'numeric',
      value: 4,
      min: 0,
      max: 9,
      step: 1,
      options: [],
      lastChangedAt: 7,
    }
    expect(page(DeviceType.Control, { slices: { control: value } }).page).toMatchObject({
      since: 7,
    })
  })

  it('a light offers colours and any white only when it takes them', () => {
    const light = page(DeviceType.Light, {
      slices: { switch: on, color: { mode: 'mired', colorTemperature: 250, lastChangedAt: 1 } },
      features: [DeviceFeature.LightColorRgb, DeviceFeature.LightColorMired],
    }).page?.light
    expect(light?.colors).toHaveLength(8)
    expect(light?.white).toMatchObject({ kelvin: 4000, min: 2700, max: 6500 })
    const plain = page(DeviceType.Switch, { slices: { switch: on } }, DeviceRole.SwitchLight)
    expect(plain.page?.light).toEqual({ current: null, colors: [], white: null })
  })

  it('a number says its decimals and how it reads in each of the two ways a person may choose', () => {
    const slices = { control: { kind: 'numeric', value: 21, options: [], lastChangedAt: 1 } }
    const device = { id: 7, type: DeviceType.Control, role: null, name: 'Dev', online: true }
    const known = { device: { ...device, quantity: 'temperature' as const }, slices }
    const celsius = { unit: '°C', scale: 1, offset: 0 }
    const fahrenheit = { unit: '°F', scale: expect.closeTo(1.8), offset: expect.closeTo(32) }
    expect(page('', { ...known, page: { display: { precision: 1 } } }).page?.control).toEqual({
      reads: { by: 'temperature', metric: celsius, imperial: fahrenheit },
      precision: 1,
      dateTime: null,
    })
    // The unit chosen for the device wins over the person's.
    expect(page('', { ...known, page: { display: { unit: '°F' } } }).page?.control?.reads).toEqual({
      by: 'temperature',
      metric: fahrenheit,
      imperial: fahrenheit,
    })
    const bare = page(DeviceType.Control, { slices }).page?.control?.reads
    expect(bare).toMatchObject({ by: 'system', metric: { unit: null, scale: 1, offset: 0 } })
  })

  it('a date says its shape and how it is set', () => {
    const slices = {
      control: { kind: 'datetime', value: '07:30:00', options: [], lastChangedAt: 1 },
    }
    expect(
      page(DeviceType.Control, { slices, page: { dateTimeShape: 'time' } }).page?.control?.dateTime,
    ).toMatchObject({ shape: 'time', value: '07:30:00', valueArg: 'control.value' })
  })

  it('a lock names its linked door, and is left out when nobody could say', () => {
    const part = {
      slices: { 'lock-control': { state: 'unlocked', lastChangedAt: 1 } },
      features: [DeviceFeature.LockOpen],
    }
    const linked = page(DeviceType.Lock, {
      ...part,
      page: { lockDoor: { deviceId: 9, name: 'Sample contact', open: true } },
    }).page?.lock
    expect(linked).toMatchObject({
      door: { deviceId: 9, name: 'Sample contact', open: true },
      doorOpen: true,
      latch: { confirm: 'press', call: { method: 'open' } },
    })
    expect(page(DeviceType.Lock, { ...part, page: { lockDoor: null } }).page?.lock?.door).toBeNull()
    expect(page(DeviceType.Lock, part).page).toBeUndefined()
  })

  it('a jammed lock offers no latch', () => {
    const jammed = page(DeviceType.Lock, {
      slices: { 'lock-control': { state: 'jammed', lastChangedAt: 1 } },
      features: [DeviceFeature.LockOpen],
      page: { lockDoor: null },
    })
    expect(jammed.page?.lock?.latch).toBeNull()
  })

  it('a fan lists its saved presets, and only the commands its provider has', () => {
    const slices = {
      switch: on,
      'fan-control': {
        speed: 40,
        preset: '',
        availablePresets: [],
        direction: 'forward',
        oscillating: false,
        lastChangedAt: 1,
      },
    }
    const fan = page(DeviceType.Fan, {
      slices,
      implementedMethods: { 'fan-control': ['setPercentage'] },
      page: { fanPresets: [{ id: 'p1', name: 'Night' }] },
    })
    expect(fan.page?.fan?.saved).toMatchObject([
      { name: 'Night', call: { method: 'applyPreset', args: { presetId: 'p1' } } },
    ])
    expect(fan.rows.find((r) => r.id === 'fan')?.controls.map((c) => c.kind)).toEqual(['slider'])
    expect(page(DeviceType.Fan, { slices }).page).not.toHaveProperty('fan')
  })

  it('a siren asks before it sounds, says when it ends and what it can be asked for', () => {
    const siren = page(DeviceType.Siren, {
      slices: {
        siren: {
          active: true,
          activeUntil: NOW + 9_000,
          durationSeconds: 10,
          lastTriggeredAt: NOW,
          lastFetchedAt: 1,
        },
      },
      page: {
        sirenOptions: {
          allowedSeconds: [10, 30],
          rangeSeconds: null,
          defaultSeconds: 10,
          allowedPlays: null,
          rangePlays: null,
          defaultPlays: null,
          unit: 'seconds',
          secondsPerPlay: null,
          source: 'camera',
          fetchedAt: 1,
        },
      },
    }).page?.siren
    expect(siren).toMatchObject({
      sounding: true,
      // An Italian text without the hash of its English one is not served: it would read in English.
      title: { en: 'Sounding', it: 'Sta suonando' },
      endsAt: NOW + 9_000,
      sound: {
        label: { en: 'Sound', it: 'Suona' },
        confirm: 'press',
        call: { cap: 'siren', method: 'trigger' },
      },
      stop: { label: { it: 'Ferma' } },
      amounts: [{ arg: 'durationSeconds', values: [10, 30] }],
    })
    const bySwitch = page(
      DeviceType.Switch,
      { slices: { switch: { on: null, lastChangedAt: 0 } } },
      DeviceRole.Siren,
    ).page?.siren
    expect(bySwitch).toMatchObject({ sounding: null, endsAt: null, amounts: [] })
    const silent = page(DeviceType.Siren, { slices: { switch: { on: false, lastChangedAt: 5 } } })
    expect(silent.page?.siren?.title).toEqual({ en: 'Silent', it: 'Silenziosa' })
  })

  it('a person without the right is told which parts are gated', () => {
    const model = page(DeviceType.Light, {
      slices: { switch: on },
      switchOptions: { ...SWITCH_DEFAULT_OPTIONS, supportsPowerCycle: true },
      access: { canActuate: false },
    })
    expect(model.gated).toEqual(expect.arrayContaining(['page.powerCycle', 'page.light']))
  })
})
