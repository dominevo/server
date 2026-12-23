/** The fan page of the approved mockup: five fans, the mockup's data. */
import { FanOscillationAxisSchema, oscillationControlsOf } from '@dominevo/types'
import type { MenuOption } from '../parts/MenuButton'
import type { FanAxisModel, FanAxisName, FanCardModel } from '../scenes/fan/model'
import type { CardOrientation } from '../shell/model'
import { mockupCommon } from './common'

export interface FanFixture {
  readonly id: string
  readonly caption: string
  readonly orientation: CardOrientation
  readonly model: FanCardModel
}

const MINUTE_MS = 60_000
const presets = (names: readonly string[]): readonly MenuOption[] =>
  names.map((n) => ({ id: `device:${n}`, label: n, glyph: 'fanOnly' }))

export interface AxisReadings {
  readonly oscillating: boolean | null
  readonly sweepFrom: number | null
  readonly sweepTo: number | null
  readonly angle: number | null
  readonly min: number | null
  readonly max: number | null
  readonly step: number | null
  readonly minSpan: number | null
}

const SWEEPING: AxisReadings = {
  oscillating: true,
  sweepFrom: -45,
  sweepTo: 45,
  angle: 0,
  min: -60,
  max: 60,
  step: 5,
  minSpan: 30,
}

/** One axis as the hub's hero model lists it: the readings, and the chips and steps the hub computes from them. */
export function heroAxis(name: FanAxisName, readings: Partial<AxisReadings> = {}): FanAxisModel {
  const r = { ...SWEEPING, ...readings }
  const controls = oscillationControlsOf(FanOscillationAxisSchema.parse(r))
  return {
    axis: name,
    label:
      name === 'horizontal'
        ? { en: 'Horizontal', it: 'Orizzontale' }
        : { en: 'Vertical', it: 'Verticale' },
    icon: name === 'horizontal' ? 'move-horizontal' : 'move-vertical',
    ...r,
    spanOptions: [...controls.spanOptions],
    spans: controls.spans.map((span) => ({ ...span })),
    from: controls.from,
    to: controls.to,
    fixed: controls.fixed,
  }
}

const common = (name: string, integration: string, watts: number): FanCardModel['common'] => ({
  ...mockupCommon({
    name,
    integration,
    watts,
    supplyName: 'Presa studio',
    consumables: [],
    remote: [
      { id: 'power', label: 'Accendi / spegni', glyph: 'power' },
      { id: 'up', label: 'Più veloce', glyph: 'plus' },
      { id: 'down', label: 'Più lento', glyph: 'minus' },
      { id: 'osc', label: 'Oscillazione', glyph: 'swingHorizontal' },
      { id: 'preset', label: 'Preset', glyph: 'fanOnly' },
    ],
  }),
  battery: null,
  consumables: null,
})

const BASE = {
  since: '1 h',
  presets: [],
  preset: null,
  direction: null,
  oscillating: null,
  axes: null,
  timer: { defaultMinutes: 60, maxMinutes: 720, endsAt: null },
} satisfies Partial<FanCardModel>

/** `now` anchors the running timer, so a shot always shows the same countdown. */
export function fanFixtures(now: number = Date.now()): readonly FanFixture[] {
  return [
    {
      id: 'fan-ceiling',
      caption: 'Velocità a scatti · direzione',
      orientation: 'vertical',
      model: {
        ...BASE,
        common: common('Ventilatore soffitto', 'Tuya', 23),
        on: true,
        speed: 50,
        speedStep: 25,
        direction: 'forward',
      },
    },
    {
      id: 'fan-tower',
      caption: 'Oscillazione · preset',
      orientation: 'vertical',
      model: {
        ...BASE,
        common: common('Ventilatore a colonna', 'Dreo', 21),
        on: true,
        speed: 70,
        speedStep: 10,
        oscillating: true,
        presets: presets(['Normale', 'Notte', 'Naturale']),
        preset: 'device:Normale',
        timer: { defaultMinutes: 60, maxMinutes: 720, endsAt: now + 42 * MINUTE_MS },
        readings: [
          { id: 'temperature-0', name: 'Temperatura', value: '22,4 °C' },
          { id: 'humidity-1', name: 'Umidità', value: '47 %' },
        ],
      },
    },
    {
      id: 'fan-axes',
      caption: 'Dreo · oscillazione 3D, angoli regolabili',
      orientation: 'vertical',
      model: {
        ...BASE,
        common: common('Ventilatore studio', 'Home Assistant · Dreo', 17),
        on: true,
        speed: 60,
        speedStep: 10,
        presets: presets(['Normale', 'Naturale', 'Notte', 'Turbo']),
        preset: 'device:Normale',
        axes: {
          horizontal: heroAxis('horizontal'),
          vertical: heroAxis('vertical', {
            sweepFrom: 0,
            sweepTo: 60,
            angle: 15,
            min: -30,
            max: 90,
          }),
        },
      },
    },
    {
      id: 'fan-axis-fixed',
      caption: 'Dreo · un asse fisso, uno che oscilla',
      orientation: 'vertical',
      model: {
        ...BASE,
        common: common('Ventilatore salotto', 'Home Assistant · Dreo', 15),
        on: true,
        speed: 40,
        speedStep: 10,
        axes: {
          horizontal: heroAxis('horizontal', { oscillating: false, angle: -15 }),
          vertical: heroAxis('vertical', { sweepFrom: -10, sweepTo: 50, min: -30, max: 90 }),
        },
      },
    },
    {
      id: 'fan-axis-unknown-limits',
      caption: "Un asse senza limiti dichiarati: solo l'interruttore",
      orientation: 'vertical',
      model: {
        ...BASE,
        common: common('Ventilatore camera ospiti', 'Home Assistant', 12),
        on: true,
        speed: 30,
        speedStep: 10,
        axes: {
          horizontal: heroAxis('horizontal', {
            sweepFrom: null,
            sweepTo: null,
            min: null,
            max: null,
            step: null,
            minSpan: null,
          }),
          vertical: null,
        },
      },
    },
    {
      id: 'fan-onoff',
      caption: 'Solo acceso / spento',
      orientation: 'vertical',
      model: {
        ...BASE,
        common: common('Aspiratore bagno', 'Shelly', 7),
        on: true,
        speed: null,
        speedStep: 1,
      },
    },
    {
      id: 'fan-off',
      caption: 'Spento',
      orientation: 'vertical',
      model: {
        ...BASE,
        common: common('Ventilatore camera', 'Xiaomi', 0),
        on: false,
        speed: 40,
        speedStep: 1,
        oscillating: false,
      },
    },
  ]
}
