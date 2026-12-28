/** What a tile without controls says, by the room it has. Pure. */
import type { DeviceTile } from '@dominevo/types'
import { withUnit } from '../tenths'

export interface SimpleTexts {
  /** Under the icon in one cell, and large at the end of four. */
  readonly short: string
  /** Under the name, where the short one does not stand by itself. */
  readonly line: string
  /** Under the name, beside the large one: never the same words twice. */
  readonly rest: string
}

export interface SimpleTextOptions {
  readonly language: string
  /** "now 19.5°" */
  readonly now: (value: string) => string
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
  const state = tile.stateText.text
  const value = tile.value?.text ?? ''
  const short = isSaid(value) ? value : state
  return { short, line: joined(state, value), rest: state === short ? '' : joined(state) }
}
