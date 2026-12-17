/**
 * The look presets of a record, as one-click chips (planning#1259 S2.4). A chip says what it will
 * fill (a colour dot and a name); what a pick does is the owner's (`onPick`). Nothing is picked
 * for good: it fills the form's fields, which the person still saves or discards.
 */
import type { JSX } from 'react'
import type { GroupLookPreset } from '@dominevo/types'
import { cn } from '../lib/cn'
import { useUiText } from '../contexts/ui-text'
import { Button } from '../primitives/button'

export interface LookPresetPickerProps {
  readonly presets: readonly GroupLookPreset[]
  readonly busy?: boolean
  readonly disabled?: boolean
  readonly onPick: (preset: GroupLookPreset) => void
}

export function LookPresetPicker({
  presets,
  busy,
  disabled,
  onPick,
}: LookPresetPickerProps): JSX.Element | null {
  const t = useUiText()
  if (presets.length === 0) return null
  return (
    <div className="space-y-1.5">
      <span className="block text-caption font-medium text-foreground">
        {t('uiLibrary.imageField.presets', 'Presets')}
      </span>
      <div className="flex flex-wrap gap-1.5" role="group">
        {presets.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            variant="unstyled"
            disabled={disabled === true || busy === true}
            onClick={() => onPick(preset)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 text-caption text-foreground',
              'transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50',
            )}
          >
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-sm border border-border"
              // ui-check-ok: a preset shows its own colour
              style={{ backgroundColor: preset.color }}
            />
            {preset.name}
          </Button>
        ))}
      </div>
    </div>
  )
}
