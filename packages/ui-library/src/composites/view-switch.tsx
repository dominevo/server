/**
 * ViewSwitch — a segmented table | grid (or any two-or-more) choice.
 *
 * The parent owns `value` and `onChange`. A control with one option is not
 * rendered. It remembers nothing: the page stores the choice.
 */
import { type JSX, type KeyboardEvent, type ReactNode } from 'react'
import { type LucideIcon } from 'lucide-react'
import { cn } from '../lib/cn'

export interface ViewSwitchOption<T extends string> {
  readonly id: T
  readonly label: string
  readonly icon?: LucideIcon
  /** The option cannot be picked (it stays visible; a selected disabled option stays selected). */
  readonly disabled?: boolean
  /** Native tooltip, e.g. the hint of a segment. */
  readonly title?: string
  /** Second line under the label (`appearance="cards"`). */
  readonly description?: string
  /** Content pinned to the end of the row, e.g. a status badge (`appearance="cards"`). */
  readonly trailing?: ReactNode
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
   */
  readonly appearance?: 'segments' | 'cards'
  /** Prefix for `data-testid` on the group (`${testId}`) and each option (`${testId}-${id}`). */
  readonly testId?: string
}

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
  testId,
}: ViewSwitchProps<T>): JSX.Element | null {
  if (options.length < (allowSingle ? 1 : 2)) return null
  const cards = appearance === 'cards'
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
          : 'inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border bg-background p-0.5',
        className,
      )}
    >
      {options.map((option) => {
        const active = value === option.id
        const Icon = option.icon
        const inert = disabled || option.disabled === true
        return (
          <button // ui-check-ok: segmented view switch; Button padding fights the segment
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={inert}
            title={option.title}
            tabIndex={tabStop?.id === option.id ? 0 : -1}
            data-testid={testId === undefined ? undefined : `${testId}-${option.id}`}
            onClick={() => {
              if (!active) onChange(option.id)
            }}
            className={cn(
              cards
                ? 'flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors'
                : 'inline-flex h-7 items-center gap-1 whitespace-nowrap rounded px-2 text-xs font-medium transition-colors',
              cards
                ? active
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-surface text-foreground enabled:hover:bg-surface-hover'
                : active
                  ? 'bg-primary/10 text-primary'
                  : 'text-foreground-subtle enabled:hover:bg-surface-hover enabled:hover:text-foreground',
              inert && 'cursor-not-allowed opacity-60',
            )}
          >
            {cards ? (
              <>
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
                {option.label}
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}
