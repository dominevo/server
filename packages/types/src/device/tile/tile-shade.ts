/**
 * How a device is drawn in one state: the row of the look table, the tone and whether it is solid
 * (planning#1639, D1275). The ONE place that puts them together: the tile, the hero model and its row
 * all read it, so no surface has to guess `lit` from a state word.
 */
import type { HeroSceneMode } from '../hero/hero-scene.js'
import type { HeroState, HeroTone } from '../hero/hero-state.js'
import { tileStateOf, type TileIdentity, type TileStateReading } from './tile-identity.js'
import { tileLitOf, tileLookOf, tileToneOf, type TileStateLook } from './tile-look.js'

export interface TileShadeInput {
  readonly identity: TileIdentity
  readonly hero: HeroState
  /** What a cap says of the tile state; one about another kind is not read. */
  readonly reading: TileStateReading | undefined
  readonly mode: HeroSceneMode | null
}

export interface TileShade {
  readonly state: string
  /** `null` when the role has no such state. */
  readonly look: TileStateLook | null
  readonly tone: HeroTone
  readonly lit: boolean
}

export function tileShadeOf(input: TileShadeInput): TileShade {
  const { identity, hero, reading, mode } = input
  const { kind, role } = identity
  const state = tileStateOf(identity, hero, reading)
  const look = tileLookOf(kind, role, state)
  const activity = reading?.kind === kind ? reading.activity : undefined
  const tone = tileToneOf(kind, state, look?.tone ?? 'muted', mode, activity)
  const lit = tileLitOf({ kind, state, tone, primary: look?.primary ?? null, mode })
  return { state, look, tone, lit }
}
