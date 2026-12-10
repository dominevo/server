/**
 * The window toggle every chart of the family uses: a small segmented control
 * of presets. Pure display — the parent owns `value` and `onChange`. A control
 * with one option is not rendered.
 */
import { type JSX } from 'react'
import { ViewSwitch } from '../view-switch'

export interface ChartWindowOption<TId extends string> {
  readonly id: TId
  readonly label: string
}

export interface ChartWindowToggleProps<TId extends string> {
  readonly options: readonly ChartWindowOption<TId>[]
  readonly value: TId
  readonly onChange: (id: TId) => void
  /** Names the group for assistive tech ("Time window"). */
  readonly ariaLabel: string
  readonly className?: string
}

export function ChartWindowToggle<TId extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: ChartWindowToggleProps<TId>): JSX.Element | null {
  return (
    <ViewSwitch
      ariaLabel={ariaLabel}
      value={value}
      onChange={onChange}
      options={options}
      className={className}
    />
  )
}
