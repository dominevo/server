/**
 * ViewSwitch — a segmented table | grid (or any two-or-more) choice.
 *
 * The parent owns `value` and `onChange`. A control with one option is not
 * rendered. It remembers nothing: the page stores the choice.
 */

import { Check, type LucideIcon } from 'lucide-react'
import { type JSX, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '../lib/cn'

export interface ViewSwitchOption<T extends string> {
  readonly id: T
  readonly label: string
  /** Before the label, in a segment and in a card. */
  readonly icon?: LucideIcon
  /** The option cannot be picked (it stays visible; a selected disabled option stays selected). */
  readonly disabled?: boolean
  /** Native tooltip, e.g. the hint of a segment. */
  readonly title?: string
  /** Second line under the label (`appearance="cards"`). */
  readonly description?: string
  /** Content pinned to the end of the row, e.g. a status badge (`appearance="cards"`). */
  readonly trailing?: ReactNode
  /** `data-testid` of this option; replaces the `${testId}-${id}` default. */
  readonly testId?: string
  /** The id of the panel this option controls (`aria-controls`), for a strip that swaps a view. */
  readonly controls?: string
  /** `appearance="swatches"`: the class that paints the round swatch (a theme-token background). */
  readonly swatchClassName?: string
}

export interface ViewSwitchProps<T extends string> {
  readonly options: readonly ViewSwitchOption<T>[]
  /** `undefined` while the choice is not known yet: no option is shown as picked. */
  readonly value: T | undefined
  readonly onChange: (id: T) => void
  /** Names the group for assistive tech ("Layout"). */
  readonly ariaLabel: string
  readonly className?: string
  /**
   * `auto` (default): an arrow key selects the option it lands on. `manual`: arrows only
   * move focus and a click / Enter / Space selects; use it when a pick has a cost (a write).
   */
  readonly activation?: 'auto' | 'manual'
  /** Render even one option: the row carries information of its own (a node and its status). */
  readonly allowSingle?: boolean
  /** Every option is inert (a write is in flight, the data is not loaded). */
  readonly disabled?: boolean
  /**
   * `segments` (default): one compact inline strip. `cards`: a column of full-width
   * rows carrying `description` / `trailing`; pass a `className` to lay them in a grid.
   * `swatches`: round colour dots painted by each option's `swatchClassName`; the label
   * names the dot for assistive tech and is not drawn.
   */
  readonly appearance?: 'segments' | 'cards' | 'swatches'
  /**
   * `compact` (default): 28 px segments. `touch`: 36 px tall on a phone and 28 px from `md` up,
   * for a control a thumb must hit (`segments` only). `large`: 44 px on a phone and 36 px from `md`
   * up, in the text size of a form, for a choice that is the content of a dialog.
   */
  readonly size?: 'compact' | 'touch' | 'large'
  /** `segments`: stretch the strip to its container and share the width between the options. */
  readonly fill?: boolean
  /** `segments`: draw the icon alone; the label names it. An option without an icon keeps its label. */
  readonly iconsOnly?: boolean
  /** Prefix for `data-testid` on the group (`${testId}`) and each option (`${testId}-${id}`). */
  readonly testId?: string
}

const SEGMENT_SIZES = {
  compact: 'h-7 text-xs',
  touch: 'h-9 text-xs md:h-7',
  large: 'h-11 text-sm md:h-9',
} as const

export function ViewSwitch<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  disabled = false,
  allowSingle = false,
  activation = 'auto',
  appearance = 'segments',
  size = 'compact',
  fill = false,
  iconsOnly = false,
  testId,
}: ViewSwitchProps<T>): JSX.Element | null {
  if (options.length < (allowSingle ? 1 : 2)) return null
  const cards = appearance === 'cards'
  const swatches = appearance === 'swatches'
  const enabled = options.filter((o) => !disabled && o.disabled !== true)
  const tabStop = enabled.find((o) => o.id === value) ?? enabled[0]

  // Arrow keys (and Home / End) move through the enabled options, as a native radio group
  // does. `auto` selects as focus moves; `manual` only moves focus, a click / Enter / Space picks.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
    const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
    if (!forward && !backward && event.key !== 'Home' && event.key !== 'End') return
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    const focused = options.findIndex((o) => buttons[options.indexOf(o)] === document.activeElement)
    const anchorId = activation === 'manual' && focused >= 0 ? options[focused]?.id : value
    const at = enabled.findIndex((o) => o.id === anchorId)
    let target: ViewSwitchOption<T> | undefined
    if (event.key === 'Home') target = enabled[0]
    else if (event.key === 'End') target = enabled[enabled.length - 1]
    else if (at < 0) target = forward ? enabled[0] : enabled[enabled.length - 1]
    else target = enabled[(at + (forward ? 1 : enabled.length - 1)) % enabled.length]
    if (target === undefined) return
    event.preventDefault()
    if (activation === 'auto' && target.id !== value) onChange(target.id)
    buttons[options.findIndex((o) => o.id === target.id)]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      data-testid={testId}
      onKeyDown={onKeyDown}
      className={cn(
        cards
          ? 'flex flex-col gap-1.5'
          : swatches
            ? // The ring of the picked dot is drawn outside it: a scrolling form would cut it off.
              'flex flex-wrap gap-2 p-1'
            : cn(
                // A strip wider than its container scrolls inside itself, never past it.
                'max-w-full items-center gap-0.5 overflow-x-auto rounded-md border border-border bg-background p-0.5',
                fill ? 'flex w-full' : 'inline-flex shrink-0',
              ),
        className,
      )}
    >
      {options.map((option) => {
        const active = value === option.id
        const Icon = option.icon
        const bare = iconsOnly && !cards && !swatches && Icon !== undefined
        const inert = disabled || option.disabled === true
        return (
          <button // ui-check-ok: segmented view switch; Button padding fights the segment
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={inert}
            title={option.title ?? (bare ? option.label : undefined)}
            tabIndex={tabStop?.id === option.id ? 0 : -1}
            aria-label={swatches || bare ? option.label : undefined}
            aria-controls={option.controls}
            data-testid={
              option.testId ?? (testId === undefined ? undefined : `${testId}-${option.id}`)
            }
            onClick={() => {
              if (!active) onChange(option.id)
            }}
            className={cn(
              swatches
                ? 'flex h-7 w-7 items-center justify-center rounded-full ring-offset-2 ring-offset-background'
                : cards
                  ? 'flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors'
                  : cn(
                      'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 font-medium transition-colors',
                      fill && 'flex-1 justify-center',
                      SEGMENT_SIZES[size],
                    ),
              swatches
                ? cn(option.swatchClassName, active && 'ring-2 ring-foreground')
                : cards
                  ? active
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-surface text-foreground enabled:hover:bg-surface-hover'
                  : active
                    ? 'bg-primary/10 text-primary-text'
                    : 'text-foreground-subtle enabled:hover:bg-surface-hover enabled:hover:text-foreground',
              inert && 'cursor-not-allowed opacity-60',
            )}
          >
            {swatches ? (
              active ? (
                <Check className="h-3.5 w-3.5 text-background" aria-hidden />
              ) : null
            ) : cards ? (
              <>
                {Icon !== undefined ? <Icon className="h-4 w-4 shrink-0" aria-hidden /> : null}
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{option.label}</span>
                  {option.description !== undefined && (
                    <span className="block truncate text-caption text-foreground-subtle">
                      {option.description}
                    </span>
                  )}
                </span>
                {option.trailing}
              </>
            ) : (
              <>
                {Icon !== undefined ? <Icon className="h-3.5 w-3.5" aria-hidden /> : null}
                {bare ? null : option.label}
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}
