/** The large control of a tile, in the room under its name. */
import type { ReactNode } from 'react'
import type { LargeForm } from '../../model/large-form'
import type { GridSize } from '../../model/layout'
import { AlarmControl } from './AlarmControl'
import { type LargeProps, LevelControl, PositionControl, SpeedControl } from './BarControls'
import { ButtonsControl } from './ButtonsControl'
import { isWide, ThermalControl } from './ThermalControl'

export interface LargeControlsProps extends LargeProps {
  /** A player draws its whole tile (`PlayerTile`). */
  readonly form: Exclude<LargeForm, 'player'>
  readonly size: GridSize
}

function Control({ form, size, ...props }: LargeControlsProps): ReactNode {
  switch (form) {
    case 'level':
      return <LevelControl {...props} />
    case 'position':
      return <PositionControl {...props} />
    case 'speed':
      return <SpeedControl {...props} />
    case 'thermal':
      return <ThermalControl {...props} wide={isWide(size)} />
    case 'alarm':
      return <AlarmControl {...props} />
    case 'buttons':
      return <ButtonsControl {...props} />
  }
}

export function LargeControls(props: LargeControlsProps): ReactNode {
  return (
    <div className="absolute inset-x-3 top-15 bottom-3">
      <Control {...props} />
    </div>
  )
}
