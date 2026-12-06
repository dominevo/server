/**
 * The icon of ONE area.
 *
 * The control itself is `IconPicker` from ui-library — the same one the device
 * override uses, over the same catalog and the same search (D854). What is left
 * here is the room's half: the labels this UI gives it, the English room words
 * that make "kitchen" reach `utensils` (they live in the catalog's synonym
 * overlay, so they are searchable everywhere), and what clearing means.
 *
 * The button is the icon itself rather than a menu entry: the icon is what the
 * operator is choosing and what they will see in the viewer's location filter,
 * so the control shows the current answer at all times. A room with no icon
 * shows the fallback pin — the same glyph every surface draws for it — so the
 * header never has a hole where an unchosen icon would be.
 *
 * Clearing is NOT "inherit" here: a room with no icon has no other answer to
 * fall back to, so the clear tile wears `Ban` rather than the pin, which would
 * be indistinguishable from picking the pin.
 */
import { IconPicker, type IconPickerLabels } from '@dominevo/ui-library'
import { type IconKey } from '@dominevo/types'
import { Ban, MapPin } from 'lucide-react'

export interface AreaIconPickerProps {
  /** The room this picker belongs to — used for the accessible names. */
  readonly name: string
  /** The stored assignment, or `null` when the operator has chosen none. */
  readonly icon: IconKey | null
  readonly busy: boolean
  /** `null` clears the assignment. */
  readonly onPick: (icon: IconKey | null) => void | Promise<void>
}

export function AreaIconPicker({ name, icon, busy, onPick }: AreaIconPickerProps) {
  const labels: IconPickerLabels = {
    trigger: `Change the icon of ${name}`,
    panel: `Icon for ${name}`,
    searchPlaceholder: 'Search icons',
    clear: 'No icon',
    noMatches: 'No icon matches that',
  }

  return (
    <IconPicker
      value={icon}
      onPick={onPick}
      fallbackGlyph={MapPin}
      clearGlyph={Ban}
      labels={labels}
      disabled={busy}
    />
  )
}
