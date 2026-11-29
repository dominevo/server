import { type KeyboardEvent, type ReactElement, useRef } from 'react'
import { cn } from '../../../lib/cn'
import { Button } from '../../../primitives/button'
import type { CardGlyph } from '../icons'
import { useCardGating } from '../shell/gating'
import { CardIcon } from './CardIcon'

export interface ButtonGroupOption {
  readonly id: string
  readonly label: string
  /** `actions` mode: this one command is unavailable now (already on, busy). */
  readonly disabled?: boolean
  readonly glyph?: CardGlyph
}

export interface ButtonGroupProps {
  readonly options: readonly ButtonGroupOption[]
  readonly value: string | null
  readonly onChange: (id: string) => void
  readonly ariaLabel: string
  readonly disabled?: boolean
  /** False for a choice that only changes what is SHOWN (a tab): gating leaves it alone. */
  readonly actuates?: boolean
  readonly testId?: string
  /**
   * `choice` (default): mutually exclusive chips, one pressed. `actions`: one
   * joined strip of commands, none pressed; `value` is ignored.
   */
  readonly mode?: 'choice' | 'actions'
  /**
   * The radio pattern for a choice that swaps a view (a tab strip): one tab
   * stop on the chosen chip, Left / Right / Home / End move and choose. Off by
   * default: a settings choice keeps every chip tabbable.
   */
  readonly roving?: boolean
  /** The id of the panel each chip controls (`aria-controls`), per option id. */
  readonly panelId?: (optionId: string) => string
}

/** A row of mutually exclusive chips (presets, heat / cool / auto). */
export function ButtonGroup({
  options,
  value,
  onChange,
  ariaLabel,
  disabled,
  actuates = true,
  testId,
  mode = 'choice',
  roving = false,
  panelId,
}: ButtonGroupProps): ReactElement {
  const groupRef = useRef<HTMLDivElement>(null)
  const shell = useCardGating()
  const gating = actuates ? shell : { blocked: false, reason: null }
  const off = disabled === true || gating.blocked
  if (mode === 'actions') {
    return (
      <div
        role="group"
        aria-label={ariaLabel}
        data-testid={testId}
        className={cn(
          'inline-flex overflow-hidden rounded-md border border-border',
          gating.blocked && 'dc-gated',
        )}
      >
        {options.map((o) => (
          <Button
            key={o.id}
            type="button"
            variant="unstyled"
            disabled={off || o.disabled === true}
            title={gating.blocked ? (gating.reason ?? undefined) : undefined}
            onClick={() => onChange(o.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap border-l border-border bg-surface px-2.5 py-1.5 text-xs text-foreground transition-colors first:border-l-0 hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-45"
          >
            {o.glyph === undefined ? null : <CardIcon glyph={o.glyph} className="h-3 w-3" />}
            {o.label}
          </Button>
        ))}
      </div>
    )
  }
  const current = options.findIndex((o) => o.id === value)
  const tabStop = current >= 0 ? current : 0
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (!roving || off || options.length === 0) return
    const from = current >= 0 ? current : 0
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (from + 1) % options.length
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (from - 1 + options.length) % options.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? options.length - 1
              : -1
    const next = options[to]
    if (next === undefined) return
    e.preventDefault()
    onChange(next.id)
    groupRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[to]?.focus()
  }
  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      data-testid={testId}
      className={cn('flex flex-wrap justify-center gap-1.5', gating.blocked && 'dc-gated')}
    >
      {options.map((o, i) => (
        <Button
          key={o.id}
          type="button"
          variant="unstyled"
          role="radio"
          aria-checked={o.id === value}
          {...(roving ? { tabIndex: i === tabStop ? 0 : -1 } : {})}
          {...(panelId === undefined ? {} : { 'aria-controls': panelId(o.id) })}
          disabled={off}
          title={gating.blocked ? (gating.reason ?? undefined) : undefined}
          onClick={() => onChange(o.id)}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs transition-colors disabled:pointer-events-none disabled:opacity-45',
            o.id === value
              ? 'bg-primary/10 font-semibold text-primary'
              : 'bg-surface-hover text-foreground-muted hover:text-foreground',
          )}
        >
          {o.label}
        </Button>
      ))}
    </div>
  )
}
