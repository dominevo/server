/**
 * The control behind a `type: 'color'` settings field (planning#1259 S2.4): the field's swatches
 * and the browser's picker, over one value that is always uppercase `#RRGGBB`, no alpha.
 *
 * The text box keeps what is being typed and writes only a COMPLETE colour; leaving it puts the
 * stored value back, so a half-typed code never reaches the form.
 */
import { useEffect, useState, type JSX } from 'react'
import { cn } from '../lib/cn'
import { useUiText } from '../contexts/ui-text'
import { Button } from '../primitives/button'
import { Input } from '../primitives/input'

const HEX_COLOR = /^#[0-9A-F]{6}$/

/** `3b82f6` or `#3B82F6` as `#3B82F6`; null for anything else. */
export function normalizeHexColor(input: string): string | null {
  const body = input.trim().replace(/^#/, '').toUpperCase()
  const candidate = `#${body}`
  return HEX_COLOR.test(candidate) ? candidate : null
}

export interface ConfigColorFieldControlProps {
  /** The stored colour; anything that is not `#RRGGBB` reads as unset. */
  readonly value: unknown
  readonly swatches?: readonly string[]
  readonly disabled?: boolean
  readonly onChange: (color: string) => void
}

// ui-check-ok: a colour input must hold a value; it is invisible while none is set, so it never reads as chosen
const PICKER_FALLBACK = '#000000'

export function ConfigColorFieldControl({
  value,
  swatches,
  disabled,
  onChange,
}: ConfigColorFieldControlProps): JSX.Element {
  const t = useUiText()
  const stored = typeof value === 'string' ? normalizeHexColor(value) : null
  // The box shows the stored spelling as it is; only what the operator writes is upper-cased.
  const shown = stored === null || typeof value !== 'string' ? '' : value.trim()
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const typed = draft === '' ? null : normalizeHexColor(draft)
  const invalid = draft !== '' && typed === null

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="relative h-9 w-9 shrink-0">
          {stored === null && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md border border-dashed border-border bg-background text-foreground-subtle"
            >
              ?
            </span>
          )}
          <input
            type="color"
            aria-label={t('uiLibrary.colorField.picker', 'Pick a colour')}
            className={cn(
              'h-9 w-9 cursor-pointer rounded-md border border-border bg-background p-0.5 disabled:cursor-not-allowed disabled:opacity-50',
              stored === null && 'opacity-0',
            )}
            value={stored ?? PICKER_FALLBACK}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
          />
        </div>
        <Input
          type="text"
          aria-label={t('uiLibrary.colorField.code', 'Colour code')}
          className="flex-1 font-mono"
          value={draft}
          placeholder="#RRGGBB" // i18n-ignore: the shape of the value
          maxLength={7}
          state={invalid ? 'error' : 'default'}
          disabled={disabled}
          onChange={(e) => {
            setDraft(e.target.value)
            const next = normalizeHexColor(e.target.value)
            if (next !== null) onChange(next)
          }}
          onBlur={() => setDraft(shown)}
        />
      </div>
      {stored === null && !invalid && draft === '' && (
        <p className="text-caption text-foreground-muted">
          {t('uiLibrary.colorField.unset', 'No colour set. Pick one or type a code.')}
        </p>
      )}
      {invalid && (
        <p className="text-caption text-danger" role="alert">
          {t('uiLibrary.colorField.invalid', 'Use a colour code with six hex digits (#RRGGBB).')}
        </p>
      )}
      {swatches !== undefined && swatches.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group">
          {swatches.map((swatch) => {
            const color = normalizeHexColor(swatch)
            if (color === null) return null
            return (
              <Button
                key={color}
                type="button"
                variant="unstyled"
                aria-label={t('uiLibrary.colorField.use', 'Use {{color}}', {
                  color,
                })}
                aria-pressed={stored === color}
                disabled={disabled}
                className={cn(
                  'h-7 w-7 rounded-md border border-border transition-transform hover:scale-110 disabled:cursor-not-allowed disabled:opacity-50',
                  stored === color && 'ring-2 ring-primary ring-offset-1 ring-offset-background',
                )}
                // ui-check-ok: a swatch shows the colour it stands for
                style={{ backgroundColor: color }}
                onClick={() => onChange(color)}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
