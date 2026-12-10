/**
 * SegmentedChoice — a small, labelled single-choice group (a `ViewSwitch`): which layer the inspector's settings edit ("All accelerators" /
 * "Only hub · NPU"). 36 px tall on a phone, 28 px from `md` up (`size="touch"`).
 */
import { type JSX } from 'react'
import { ViewSwitch } from '../view-switch'

export interface SegmentedChoiceOption<T extends string> {
  readonly value: T
  readonly label: string
  /** Not pickable right now; `reason` is what the operator reads on hover. */
  readonly disabled?: boolean
  readonly reason?: string
  readonly testId?: string
}

export interface SegmentedChoiceProps<T extends string> {
  readonly label: string
  readonly options: readonly SegmentedChoiceOption<T>[]
  readonly value: T
  readonly onChange: (next: T) => void
  /** `manual` when a pick has a cost (a write): arrows move focus, Enter / Space picks. */
  readonly activation?: 'auto' | 'manual'
}

export function SegmentedChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  activation,
}: SegmentedChoiceProps<T>): JSX.Element | null {
  return (
    <ViewSwitch<T>
      ariaLabel={label}
      value={value}
      onChange={onChange}
      size="touch"
      activation={activation}
      allowSingle
      options={options.map((option) => ({
        id: option.value,
        label: option.label,
        disabled: option.disabled,
        title: option.disabled === true ? option.reason : undefined,
        testId: option.testId,
      }))}
    />
  )
}
