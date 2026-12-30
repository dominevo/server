/** A light, a fan and a cover: a bar with their buttons, in one row or under a header. */
import type { ReactNode } from 'react'
import { isStop, pressesOf } from '../../model/large-form'
import {
  ColourMenu,
  DirectionPad,
  type LargeProps,
  LevelSetter,
  PositionBar,
  SpeedBar,
  useColours,
  useDirection,
} from '../large/BarControls'
import { PartPad } from '../large/TilePads'
import type { ControlProps } from './control-props'
import { BesideColumn, Block, FIXED, IN_ROW, Strip, Three } from './parts'

/** From here a row has room for a bar beside three buttons. */
const WIDE = 4

type Pressed = Pick<LargeProps, 'tile' | 'commands'>

/** What turns it on and off is the first thing the hub offers. */
function Power({ tile, commands, className }: Pressed & { readonly className: string }): ReactNode {
  const [power] = pressesOf(tile)
  return power && <PartPad part={power} tile={tile} commands={commands} className={className} />
}

interface BarFormProps {
  readonly control: ControlProps
  readonly bar: (orientation: 'vertical' | 'horizontal') => ReactNode
  /** The second button, given what it is laid out with. */
  readonly more: ReactNode
}

function BarForm({ control, bar, more }: BarFormProps): ReactNode {
  const { size, tile, commands, look } = control
  if (size.h === 1) {
    return (
      <Strip control={control}>
        <Power tile={tile} commands={commands} className={FIXED} />
        <div className="min-w-0 flex-1">{bar('horizontal')}</div>
        {size.w >= WIDE && more !== null && <div className="flex w-11.5 flex-none">{more}</div>}
      </Strip>
    )
  }
  return (
    <Block control={control} look={look}>
      <BesideColumn bar={bar(size.w >= WIDE ? 'horizontal' : 'vertical')}>
        <Power tile={tile} commands={commands} className="min-h-0 flex-1" />
        {more}
      </BesideColumn>
    </Block>
  )
}

export function LightForm(control: ControlProps): ReactNode {
  const { tile, deviceId, commands } = control
  const colours = useColours(tile, deviceId)
  return (
    <BarForm
      control={control}
      bar={(orientation) => (
        <LevelSetter tile={tile} commands={commands} orientation={orientation} />
      )}
      more={colours.length > 0 ? <ColourMenu colours={colours} commands={commands} /> : null}
    />
  )
}

export function FanForm(control: ControlProps): ReactNode {
  const { tile, deviceId, commands, size } = control
  const direction = useDirection(tile, deviceId)
  return (
    <BarForm
      control={control}
      bar={(orientation) => (
        <SpeedBar tile={tile} deviceId={deviceId} commands={commands} orientation={orientation} />
      )}
      // One row of a fan is its speed alone.
      more={
        direction && size.h > 1 ? <DirectionPad direction={direction} commands={commands} /> : null
      }
    />
  )
}

export function CoverForm(control: ControlProps): ReactNode {
  const { size, commands, look } = control
  // Up and down are directions: neither is the state.
  const tile = { ...control.tile, lit: false }
  const presses = pressesOf(tile)
  const pads = (className: string, shown = presses): ReactNode =>
    shown.map((part, at) => (
      <PartPad key={at} part={part} tile={tile} commands={commands} className={className} />
    ))
  const bar = (orientation: 'vertical' | 'horizontal'): ReactNode => (
    <PositionBar tile={tile} commands={commands} orientation={orientation} />
  )
  const stop = presses.filter(isStop)
  // Two cells high there is room for two: the directions, and while it moves what ends that.
  const fitting =
    size.h > 2
      ? presses
      : tile.state === 'moving' && stop.length > 0
        ? stop
        : presses.filter((part) => !isStop(part))
  if (size.h === 1) {
    return (
      <Strip control={control}>
        <Three>{pads(IN_ROW)}</Three>
        {size.w >= WIDE && <div className="min-w-0 flex-1">{bar('horizontal')}</div>}
      </Strip>
    )
  }
  if (size.w >= WIDE) {
    return (
      <Block control={control} look={look}>
        <div className="min-h-0 flex-1">{bar('horizontal')}</div>
        {presses.length > 0 && <div className="flex min-h-0 flex-1 gap-2">{pads(IN_ROW)}</div>}
      </Block>
    )
  }
  return (
    <Block control={control} look={look}>
      <BesideColumn bar={bar('vertical')}>{pads('min-h-0 flex-1', fitting)}</BesideColumn>
    </Block>
  )
}
