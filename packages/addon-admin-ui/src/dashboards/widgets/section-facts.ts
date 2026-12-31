/** What a section says beside its title, read from the tiles it holds. Pure. */
import type { DeviceTile } from '@dominevo/types'

export type SectionFactKind = 'temperature' | 'humidity' | 'power' | 'lights' | 'presence'

export interface SectionFact {
  readonly kind: SectionFactKind
  readonly text: string
}

const isKnown = (tile: DeviceTile): boolean => tile.state !== 'unknown' && tile.state !== 'offline'

const READINGS: Readonly<Record<string, SectionFactKind>> = {
  temperature: 'temperature',
  ambient: 'temperature',
  humidity: 'humidity',
  power: 'power',
}

/** Writes a number the way the language of the page does. */
export type WriteNumber = (value: number) => string

/** What a device says of how it is: a sensor, or a thermostat that measures. */
export function readingOf(tile: DeviceTile, write: WriteNumber): SectionFact | null {
  const kind = tile.kind === 'sensor-measurement' ? READINGS[tile.role] : undefined
  if (kind) return { kind, text: tile.value?.text ?? tile.stateText.text }
  const measured = tile.thermal?.current ?? null
  return measured === null ? null : { kind: 'temperature', text: `${write(measured)}°` }
}

function lightsOn(tiles: readonly DeviceTile[]): SectionFact | null {
  const on = tiles.filter((tile) => tile.kind === 'light' && tile.state === 'on').length
  return on > 0 ? { kind: 'lights', text: String(on) } : null
}

function presence(tiles: readonly DeviceTile[]): SectionFact | null {
  const [person, ...others] = tiles.filter((tile) => tile.kind === 'presence')
  return person && others.length === 0 ? { kind: 'presence', text: person.stateText.text } : null
}

const ORDER: readonly SectionFactKind[] = ['temperature', 'humidity', 'power', 'lights', 'presence']

/** One fact of each kind, the first device that has it; a sensor goes before a thermostat. */
export function sectionFacts(
  tiles: readonly DeviceTile[],
  most: number,
  write: WriteNumber,
): readonly SectionFact[] {
  const known = tiles.filter(isKnown)
  const sensorsFirst = [...known].sort(
    (a, b) => Number(b.kind === 'sensor-measurement') - Number(a.kind === 'sensor-measurement'),
  )
  const all = [
    ...sensorsFirst.map((tile) => readingOf(tile, write)),
    lightsOn(known),
    presence(known),
  ].filter((fact) => fact !== null)
  return ORDER.flatMap((kind) => all.find((fact) => fact.kind === kind) ?? []).slice(0, most)
}
