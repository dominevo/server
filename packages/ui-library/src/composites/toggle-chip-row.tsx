/**
 * ToggleChipRow — a row of on/off chips, the first of which is "All". Every
 * chip starts on; a tap flips it. "All" turns every chip on, and turns them
 * all off when they already are. Without `allLabel` there is no "All" chip (a
 * pick where "everything" is not an answer). The row is one line that scrolls
 * sideways (a filter strip above a list); `wrap` lays the chips on as many
 * lines as they need instead (a pick inside a form or a dialog, where every
 * choice has to be in view). The chips are the same pills as the table filter
 * bar's facets.
 */
import type { JSX } from 'react'
import { CHIP_OFF, CHIP_ON } from './data-table-filter-bar'

export interface ToggleChip {
  readonly id: string
  readonly label: string
}

export interface ToggleChipRowProps {
  readonly chips: readonly ToggleChip[]
  /** Ids that are switched OFF. Empty = all on. */
  readonly off: ReadonlySet<string>
  readonly onChange: (off: ReadonlySet<string>) => void
  /** The label of the "All" chip; omit it to offer no "All". */
  readonly allLabel?: string
  /** Wrap onto several lines instead of scrolling sideways on one. */
  readonly wrap?: boolean
  readonly ariaLabel: string
  readonly testId?: string
}

export function ToggleChipRow({
  chips,
  off,
  onChange,
  allLabel,
  wrap = false,
  ariaLabel,
  testId,
}: ToggleChipRowProps): JSX.Element {
  const allOn = chips.every((c) => !off.has(c.id))
  const toggle = (id: string): void => {
    const next = new Set(off)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange(next)
  }
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
      className={wrap ? 'flex flex-wrap gap-1' : 'flex gap-1 overflow-x-auto pb-1'}
    >
      {allLabel !== undefined && (
        <button // ui-check-ok: the filter bar's own pill chip (shared CHIP_ON/CHIP_OFF)
          type="button"
          aria-pressed={allOn}
          className={`shrink-0 ${allOn ? CHIP_ON : CHIP_OFF}`}
          onClick={() => onChange(allOn ? new Set(chips.map((c) => c.id)) : new Set())}
        >
          {allLabel}
        </button>
      )}
      {chips.map((chip) => {
        const on = !off.has(chip.id)
        return (
          <button // ui-check-ok: the filter bar's own pill chip (shared CHIP_ON/CHIP_OFF)
            key={chip.id}
            type="button"
            aria-pressed={on}
            className={`shrink-0 ${on ? CHIP_ON : CHIP_OFF}`}
            onClick={() => toggle(chip.id)}
          >
            {chip.label}
          </button>
        )
      })}
    </div>
  )
}
