/** What a tile without controls says, by the room it has. Pure. */
import type { DeviceTile } from '@dominevo/types'
import { withUnit } from '../../model/tenths'

export interface SimpleTexts {
  /** Under the icon in one cell, and large at the end of four. */
  readonly short: string
  /** Under the name, where the short one does not stand by itself. */
  readonly line: string
  /** Under the name, beside the large one: never the same words twice. */
  readonly rest: string
  /** In one cell, where the short one is too long for it: that is then read out. */
  readonly cell?: string
}

export interface SimpleTextOptions {
  readonly language: string
  /** "now 19.5°" */
  readonly now: (value: string) => string
  /** The word for a player that plays: the hub has the same one for all that runs. */
  readonly playing: string
  /** The same in one cell, where that is too long in some languages. */
  readonly playingCell: string
  /** The word for a camera that is there and sees nothing. */
  readonly online: string
}

/** "Temperature": the kind of reading of a sensor. The others only say that it is a sensor. */
export const READING_WORDS: Readonly<Partial<Record<string, string>>> = {
  temperature: 'temperatureSensor',
  ambient: 'ambientMonitor',
  humidity: 'humiditySensor',
  pressure: 'pressureSensor',
  illuminance: 'ambientLightSensor',
  wind: 'windSensor',
  rain: 'rainSensor',
  uv: 'uvSensor',
  'solar-radiation': 'solarRadiationSensor',
  'soil-moisture': 'soilMoistureSensor',
  power: 'powerSensor',
  energy: 'energySensor',
  voltage: 'voltageSensor',
  current: 'currentSensor',
  battery: 'batterySensor',
  'air-quality': 'airQualitySensor',
}

const isPlaying = ({ kind, state }: DeviceTile): boolean => kind === 'media' && state === 'playing'

function stateOf(tile: DeviceTile, options: SimpleTextOptions): string {
  const { kind, state, stateText } = tile
  if (isPlaying(tile)) return options.playing
  return kind === 'camera' && state === 'idle' ? options.online : stateText.text
}

const isSaid = (words: string): boolean => words !== '' && words !== '—'

const joined = (...texts: readonly string[]): string =>
  [...new Set(texts.filter(isSaid))].join(' · ')

/** A thermostat says what is asked of it, and beside it what there is. */
function ofThermal(tile: DeviceTile, options: SimpleTextOptions): SimpleTexts | null {
  const { thermal, stateText } = tile
  if (!thermal || thermal.target === null) return null
  const words = (value: number): string => withUnit(value, thermal.unit, options.language)
  const measured = thermal.current === null ? '' : words(thermal.current)
  return {
    short: words(thermal.target),
    line: joined(stateText.text, measured),
    rest: joined(stateText.text, measured === '' ? '' : options.now(measured)),
  }
}

export function simpleTextsOf(tile: DeviceTile, options: SimpleTextOptions): SimpleTexts {
  const thermal = ofThermal(tile, options)
  if (thermal) return thermal
  const state = stateOf(tile, options)
  const value = tile.value?.text ?? ''
  const short = isSaid(value) ? value : state
  return {
    short,
    line: joined(state, value),
    rest: state === short ? '' : joined(state),
    ...(isPlaying(tile) && short === state && { cell: options.playingCell }),
  }
}
