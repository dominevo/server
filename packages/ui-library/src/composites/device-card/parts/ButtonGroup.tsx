import { type ReactElement } from 'react'
import { cn } from '../../../lib/cn'
import { Button } from '../../../primitives/button'
import type { CardGlyph } from '../icons'
import { useCardGating } from '../shell/gating'
import { ViewSwitch } from '../../view-switch'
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
  /** The id of the panel each chip controls (`aria-controls`), per option id. */
  readonly panelId?: (optionId: string) => string
}

/**
 * A row of mutually exclusive chips (presets, heat / cool / auto). A choice is one
 * `ViewSwitch`: one tab stop on the chosen chip, arrow keys move; a strip wider than the
 * card scrolls inside itself. `actuates` picks manual activation (arrows move focus, Enter /
 * Space writes) over auto (arrows choose, for a tab that only changes the view).
 */
export function ButtonGroup({
  options,
  value,
  onChange,
  ariaLabel,
  disabled,
  actuates = true,
  testId,
  mode = 'choice',
  panelId,
}: ButtonGroupProps): ReactElement {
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
  return (
    <div
      className={cn('flex justify-center', gating.blocked && 'dc-gated')}
      title={gating.blocked ? (gating.reason ?? undefined) : undefined}
    >
      <ViewSwitch
        ariaLabel={ariaLabel}
        value={value ?? undefined}
        onChange={onChange}
        disabled={off}
        allowSingle
        testId={testId}
        activation={actuates ? 'manual' : 'auto'}
        options={options.map((o) => ({
          id: o.id,
          label: o.label,
          controls: panelId?.(o.id),
        }))}
      />
    </div>
  )
}
