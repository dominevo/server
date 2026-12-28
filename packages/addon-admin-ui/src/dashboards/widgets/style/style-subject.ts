/**
 * What the device of a widget is, for the styles it can have. Pure.
 *
 * It comes from what the hub offers on its tile, as for the large controls. A device that does not
 * answer offers nothing for a while: then its kind tells, so that its widget keeps its style and its
 * sizes until it is back.
 */
import type { DeviceTile, TileKind } from '@dominevo/types'
import type { StyleSubject } from '../../model/style-sizes'
import { formOf, type LargeForm } from '../large/large-form'

const OF_KIND: Readonly<Partial<Record<TileKind, StyleSubject>>> = {
  light: 'light',
  fan: 'fan',
  cover: 'cover',
  climate: 'climate',
  'water-heater': 'climate',
  lock: 'lock',
  alarm: 'alarm',
  media: 'player',
  switch: 'buttons',
  valve: 'buttons',
  siren: 'buttons',
  vacuum: 'buttons',
  mower: 'buttons',
}

const OF_FORM: Readonly<Record<Exclude<LargeForm, 'buttons'>, StyleSubject>> = {
  level: 'light',
  speed: 'fan',
  position: 'cover',
  thermal: 'climate',
  player: 'player',
  alarm: 'alarm',
}

function ofButtons({ kind }: DeviceTile): StyleSubject {
  if (kind === 'lock') return 'lock'
  return kind === 'light' ? 'lamp' : 'buttons'
}

/** Whether what the device offers is not known now: it is away, or nobody knows its state. */
export const isSilent = ({ state }: DeviceTile): boolean =>
  state === 'offline' || state === 'unknown'

export function styleSubjectOf(tile: DeviceTile): StyleSubject {
  if (tile.kind === 'action') return 'scene'
  if (isSilent(tile)) return OF_KIND[tile.kind] ?? 'other'
  const form = formOf(tile)
  if (form === null) return 'other'
  return form === 'buttons' ? ofButtons(tile) : OF_FORM[form]
}
