/**
 * The climate part of a device's page (planning#1422): the dial, its colour rule (D1275) and what the web card says
 * beside the rows. The scale and the rule for "works" are the web card's too, which reads them from here.
 */
import {
  type ClimateAction,
  type ClimateControlStatus,
  ClimateControlStatusSchema,
  type HvacMode,
} from '../../capabilities/climate-control.cap.js'
import { HeatingValveStatusSchema } from '../../capabilities/heating-valve.cap.js'
import { climateShadeOf } from '../tile/climate-shade.js'
import { climateOnModeOf, modeLabelOf, recordedOnMode } from './climate-view.js'
import { action } from './hero-contribution-kit.js'
import { type Draft, heroPhrase, type HeroPhrase } from './hero-draft.js'
import type { HeroPageInput } from './hero-page-parts.js'
import type { HeroPageClimate, HeroPageParts } from './hero-page-schema.js'

/** The scale of a device that declares none. */
export const CLIMATE_DEFAULT_SCALE = { min: 16, max: 30, step: 0.5 } as const

/** Dry and fan-only move towards no temperature. */
export function climateDialKindOf(mode: HvacMode): 'stretch' | 'ring' {
  return mode === 'dry' || mode === 'fan_only' ? 'ring' : 'stretch'
}

/**
 * The device moves towards its target, or does not say (then it counts as working, as on its tile).
 * An automatic mode follows what it is doing, although its tile is always lit.
 */
export function climateMovesToTarget(input: {
  readonly action: ClimateAction | null
  readonly lit: boolean
  readonly dial: 'stretch' | 'ring'
}): boolean {
  if (!input.lit || input.dial === 'ring') return input.lit
  return input.action === null || input.action === 'heating' || input.action === 'cooling'
}

const DOING: Readonly<Record<ClimateAction, HeroPhrase>> = {
  heating: heroPhrase('page.climate.heating', 'Heating'),
  cooling: heroPhrase('page.climate.cooling', 'Cooling'),
  drying: heroPhrase('page.climate.drying', 'Drying'),
  fan: heroPhrase('page.climate.fan', 'Fan running'),
  idle: heroPhrase('page.climate.idle', 'Idle'),
  off: heroPhrase('page.climate.stopped', 'Stopped'),
}

const setMode = (id: string, label: HeroPhrase, icon: 'power' | 'power-off', mode: HvacMode) =>
  action(id, label, icon, 'climate-control', 'setMode', { mode })

/** Both ends, in order; one end alone is no band. */
function bandOf(status: ClimateControlStatus): { low: number; high: number } | null {
  const { targetLow, targetHigh } = status
  if (targetLow === null || targetHigh === null) return null
  return { low: Math.min(targetLow, targetHigh), high: Math.max(targetLow, targetHigh) }
}

/** The modes to ask from; empty when it remembers one, or has only one to start. */
function startModesOf(status: ClimateControlStatus): Draft<HeroPageClimate>['startModes'] {
  const running = status.availableModes.filter((mode) => mode !== 'off')
  if (running.length < 2 || recordedOnMode<HvacMode>(running, status.lastActiveMode) !== null) {
    return []
  }
  const first = climateOnModeOf(running, undefined)
  return [...running]
    .sort((a, b) => Number(b === first) - Number(a === first))
    .map((mode) => setMode(`climate.start.${mode}`, modeLabelOf(mode), 'power', mode))
}

export function climatePart(input: HeroPageInput): Draft<HeroPageParts> {
  const controlled = input.caps.includes('climate-control')
  const parsed = ClimateControlStatusSchema.safeParse(input.slices['climate-control'])
  const status = controlled && parsed.success ? parsed.data : null
  const valveSlice = HeatingValveStatusSchema.safeParse(input.slices['heating-valve'])
  const valve = input.caps.includes('heating-valve')
    ? { position: valveSlice.success ? valveSlice.data.position : null }
    : null
  if (!controlled && valve === null) return {}
  const precision = input.answers.display?.precision ?? null
  if (status === null) {
    const climate: Draft<HeroPageClimate> = {
      doing: null,
      current: null,
      humidity: null,
      targetHumidity: null,
      dial: 'stretch',
      works: false,
      target: null,
      band: null,
      valve,
      startModes: [],
      unread: controlled
        ? {
            turnOn: setMode(
              'own-power.on',
              heroPhrase('climate.climate.ownPower.turnOn.else', 'Turn on'),
              'power',
              'auto',
            ),
            turnOff: setMode(
              'own-power.off',
              heroPhrase('climate.climate.ownPower.turnOff.else', 'Turn off'),
              'power-off',
              'off',
            ),
          }
        : null,
      precision,
    }
    return { climate }
  }
  const scale = {
    min: status.minTemp ?? CLIMATE_DEFAULT_SCALE.min,
    max: status.maxTemp ?? CLIMATE_DEFAULT_SCALE.max,
    step: status.tempStep ?? CLIMATE_DEFAULT_SCALE.step,
  }
  const band = bandOf(status)
  const setsBand = input.implementedMethods?.['climate-control']?.includes('setTargetRange') ?? true
  const off = status.mode === 'off'
  const doing = status.action ?? null
  const dial = climateDialKindOf(status.mode)
  const climate: Draft<HeroPageClimate> = {
    doing: off || doing === null ? null : DOING[doing],
    current: status.currentTemp,
    humidity: status.currentHumidity,
    targetHumidity: status.targetHumidity,
    dial,
    works: climateMovesToTarget({
      action: doing,
      dial,
      lit: climateShadeOf(status, input.role).lit,
    }),
    target:
      band !== null || status.target === null
        ? null
        : {
            ...scale,
            value: status.target,
            call: { cap: 'climate-control', method: 'setTarget', args: {} },
            valueArg: 'target',
          },
    band:
      band === null
        ? null
        : {
            ...scale,
            ...band,
            call: setsBand ? { cap: 'climate-control', method: 'setTargetRange', args: {} } : null,
            lowArg: 'targetLow',
            highArg: 'targetHigh',
          },
    valve,
    startModes: off ? startModesOf(status) : [],
    unread: null,
    precision,
  }
  return { climate }
}
