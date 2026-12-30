/** A lock, a robot, a switch, a scene: buttons and nothing to set. */
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { type PressPart, pressesOf } from '../../model/large-form'
import type { PadProps } from '../large/Pad'
import { PartPad, RemotePad } from '../large/TilePads'
import type { ControlProps } from './control-props'
import { Block, IN_ROW, Strip, Three } from './parts'

/** With their words in four columns, and at all in fewer. */
const MOST_IN_ROW = 3
const WIDE = 4
/** Two rows of two; what does not fit is on the card. */
const MOST_IN_BLOCK = 4

export function ButtonsForm(control: ControlProps): ReactNode {
  const { size, tile, commands, look } = control
  const strip = size.h === 1
  const most = strip ? (size.w >= WIDE ? MOST_IN_ROW * 2 : MOST_IN_ROW) : MOST_IN_BLOCK
  const all = pressesOf(tile)
  // The remote is the last one: where they do not all fit it keeps its place.
  const presses = all.slice(0, tile.remote === true ? most - 1 : most)
  const count = presses.length + (tile.remote === true ? 1 : 0)
  const spelled = count === 1 || (strip && size.w >= WIDE && count <= MOST_IN_ROW)
  // Two icons of a lock are easily taken for each other.
  const words: PadProps['words'] = spelled ? 'beside' : tile.guarded ? 'under' : undefined
  const pad = (part: PressPart, at: number): ReactNode => (
    <PartPad
      key={at}
      part={part}
      tile={tile}
      commands={commands}
      words={words}
      className={IN_ROW}
    />
  )
  const pads = (
    <>
      {presses.map(pad)}
      {tile.remote === true && <RemotePad commands={commands} words={words} className={IN_ROW} />}
    </>
  )
  if (strip) {
    return <Strip control={control}>{count >= MOST_IN_ROW ? <Three>{pads}</Three> : pads}</Strip>
  }
  return (
    <Block control={control} look={look}>
      <div
        className={cn(
          'min-h-0 flex-1 gap-2',
          count === MOST_IN_BLOCK ? 'grid auto-rows-fr grid-cols-2' : 'flex',
        )}
      >
        {pads}
      </div>
    </Block>
  )
}
