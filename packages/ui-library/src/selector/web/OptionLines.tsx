import type { JSX } from 'react'

export interface OptionLineAria {
  readonly 'aria-labelledby'?: string
  readonly 'aria-describedby'?: string
}

/** An option with a second line is named by its label and described by that line. */
export function optionLineAria(id: string, detail: string | undefined): OptionLineAria {
  return detail === undefined
    ? {}
    : { 'aria-labelledby': `${id}-label`, 'aria-describedby': `${id}-detail` }
}

export interface OptionLinesProps {
  /** The id of the option row. */
  readonly id: string
  readonly label: string
  readonly detail: string | undefined
}

/**
 * The label of an option and, under it, its second line. The line wraps and keeps its own colour:
 * on a disabled option it is the reason, so it must stay readable while the label is dimmed.
 */
export function OptionLines({ id, label, detail }: OptionLinesProps): JSX.Element {
  if (detail === undefined) return <span className="min-w-0 flex-1 truncate">{label}</span>
  return (
    <span className="min-w-0 flex-1">
      <span id={`${id}-label`} data-option-label="" className="block truncate">
        {label}
      </span>
      <span
        id={`${id}-detail`}
        className="block break-words text-caption font-normal text-foreground-muted"
      >
        {detail}
      </span>
    </span>
  )
}
