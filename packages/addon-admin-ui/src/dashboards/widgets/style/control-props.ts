import type { ReactNode } from 'react'
import type { GridSize } from '../../model/layout'
import type { LargeProps } from '../large/BarControls'
import type { TileFrameProps } from '../TileFrame'

/** What every form of the control style is drawn from. */
export interface ControlProps extends LargeProps {
  readonly size: GridSize
  readonly look: Extract<TileFrameProps['look'], 'lit' | 'plain' | 'unknown'>
  readonly icon: ReactNode
  readonly name: string
  readonly nameHidden: boolean
  /** Its state and its value. */
  readonly line: string
  /** The shorter of the two. */
  readonly value: string
  /** Why the last command did not run. */
  readonly problem: string | null
}
