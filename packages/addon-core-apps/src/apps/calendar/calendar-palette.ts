/**
 * calendar-palette — the colours a calendar can wear, as THEME tokens.
 *
 * The hub stamps every calendar with a `#RRGGBB` (a system default, derived from its id). The app never
 * paints that hex: it maps it to the nearest of these token slots, so a calendar reads in the light and
 * the dark theme alike, and offers the same slots as its colour choices. A choice is kept on this device
 * (`calendar-prefs`); nothing is written back to the hub, whose preference call needs an administrator.
 */
import type { ColorTokens } from '@dominevo/viewer-kit'

/** The tokens a calendar may use, in the order the colour sheet lists them. */
export const CALENDAR_PALETTE = ['primary', 'info', 'success', 'warning', 'favourite', 'danger', 'live', 'stationary'] as const satisfies readonly (keyof ColorTokens)[]

export type CalendarPaletteSlot = (typeof CALENDAR_PALETTE)[number]

/** The colours the slots wear in one theme: the part of the kit's tokens this module reads. */
export type SlotColors = Readonly<Record<CalendarPaletteSlot, string>>

export function isPaletteSlot(value: unknown): value is CalendarPaletteSlot {
  return typeof value === 'string' && CALENDAR_PALETTE.some((slot) => slot === value)
}

/** The colour of a slot in the given theme. */
export function slotColor(slot: CalendarPaletteSlot, colors: SlotColors): string {
  return colors[slot]
}

function channels(hex: string): readonly [number, number, number] | null {
  const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex)
  if (m === null) return null
  return [parseInt(m[1] ?? '', 16), parseInt(m[2] ?? '', 16), parseInt(m[3] ?? '', 16)]
}

/**
 * The slot whose colour in `colors` is closest to a hub colour (squared distance in RGB). An unreadable
 * colour is the first slot. Ties go to the earlier slot, so the answer never depends on iteration order.
 * The viewer measured against its DARK theme; the kit hands a bundle only the active theme (a kit gap: the dark palette is not exposed, so a light-theme auto slot can differ from before).
 */
export function nearestSlot(hex: string, colors: SlotColors): CalendarPaletteSlot {
  const target = channels(hex)
  if (target === null) return CALENDAR_PALETTE[0]
  let best: CalendarPaletteSlot = CALENDAR_PALETTE[0]
  let bestDistance = Number.POSITIVE_INFINITY
  for (const slot of CALENDAR_PALETTE) {
    const c = channels(colors[slot])
    if (c === null) continue
    const distance = (c[0] - target[0]) ** 2 + (c[1] - target[1]) ** 2 + (c[2] - target[2]) ** 2
    if (distance < bestDistance) {
      best = slot
      bestDistance = distance
    }
  }
  return best
}

/** The slot a calendar is drawn in: the person's choice on this device, else the nearest to the hub's colour. */
export function slotFor(hubColor: string, chosen: CalendarPaletteSlot | undefined, colors: SlotColors): CalendarPaletteSlot {
  return chosen ?? nearestSlot(hubColor, colors)
}
