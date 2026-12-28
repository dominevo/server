/** What the control style is built of: one row under the name, or a header over a body. */
import { cn } from '@dominevo/ui-library'
import { type ReactNode, useContext } from 'react'
import { ControlsHidden } from '../TileCard'
import type { TileFrameProps } from '../TileFrame'
import type { ControlProps } from './control-props'

/** A button of a row: as wide as the others. */
export const IN_ROW = 'min-h-11 min-w-0 flex-1'
/** A button of a row that holds a bar: the bar takes what is left. */
export const FIXED = 'min-h-11 w-11.5 flex-none'

export interface StripProps {
  readonly control: Pick<ControlProps, 'name' | 'nameHidden' | 'value' | 'problem' | 'look'>
  /** In the place of its state. */
  readonly value?: string | undefined
  readonly children: ReactNode
}

/** One cell high: the name and the state in one small line, the controls under it. */
export function Strip({ control, value, children }: StripProps): ReactNode {
  const { name, nameHidden, problem, look } = control
  const state = value ?? control.value
  // In the editor the actions of a selected widget take their place.
  const hidden = useContext(ControlsHidden)
  return (
    <div data-look={look} className="flex h-full flex-col gap-2 bg-surface p-3">
      {problem !== null ? (
        <p role="status" className="truncate text-xs font-semibold leading-4 text-danger">
          {problem}
        </p>
      ) : (
        <div className="flex items-center gap-1.5 leading-4">
          <p
            className={
              nameHidden
                ? 'sr-only'
                : 'min-w-0 flex-1 truncate text-label font-semibold text-foreground'
            }
          >
            {name}
          </p>
          <p className="max-w-3/5 shrink-0 truncate text-xs font-semibold tabular-nums text-foreground-muted">
            {state}
          </p>
        </div>
      )}
      <div className="flex min-h-0 flex-1 gap-2">{hidden ? null : children}</div>
    </div>
  )
}

/** Three buttons beside each other are closer, so that each is wide enough on a phone. */
export const Three = ({ children }: { readonly children: ReactNode }): ReactNode => (
  <div className="-mx-0.5 flex min-h-0 min-w-0 flex-1 gap-1">{children}</div>
)

export interface HeaderProps {
  readonly control: Pick<ControlProps, 'icon' | 'name' | 'nameHidden' | 'line' | 'problem'>
  /** A long line takes two rows. */
  readonly wrap?: boolean
  /** At the end of the row. */
  readonly trailing?: ReactNode
}

export function Header({ control, wrap = false, trailing }: HeaderProps): ReactNode {
  const { icon, name, nameHidden, line, problem } = control
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2.5">
      {icon}
      <div className="min-w-0 flex-1">
        <p
          className={
            nameHidden ? 'sr-only' : 'truncate text-sm font-semibold leading-4.5 text-foreground'
          }
        >
          {name}
        </p>
        <p
          role={problem === null ? undefined : 'status'}
          className={cn(
            wrap ? 'line-clamp-2' : 'truncate',
            nameHidden ? 'text-sm font-semibold' : 'text-xs leading-4',
            problem !== null
              ? 'text-danger'
              : nameHidden
                ? 'text-foreground'
                : 'text-foreground-muted',
          )}
        >
          {problem ?? line}
        </p>
      </div>
      {trailing}
    </div>
  )
}

export interface BlockProps extends HeaderProps {
  readonly look: TileFrameProps['look']
  readonly children: ReactNode
}

/** Two cells high or more: the header of a tile, and the controls in all the room under it. */
export function Block({ control, look, children }: BlockProps): ReactNode {
  const hidden = useContext(ControlsHidden)
  return (
    <div data-look={look} className="flex h-full flex-col gap-3 bg-surface p-3">
      <Header control={control} />
      <div className="flex min-h-0 flex-1 flex-col gap-2">{hidden ? null : children}</div>
    </div>
  )
}

/** A bar with a column of buttons beside it. */
export const BesideColumn = ({
  bar,
  children,
}: {
  readonly bar: ReactNode
  readonly children: ReactNode
}): ReactNode => (
  <div className="flex min-h-0 flex-1 gap-2">
    <div className="min-w-0 flex-1">{bar}</div>
    <div className="flex w-11.5 flex-none flex-col gap-2">{children}</div>
  </div>
)
