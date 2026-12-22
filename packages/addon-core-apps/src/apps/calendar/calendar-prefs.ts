/**
 * calendar-prefs — what the Calendar app remembers on THIS device, pure.
 *
 * Per calendar id: whether the person hides it, and the palette slot they picked for it. The hub keeps
 * a per-user preference only behind an administrator call, so a viewer user's choice lives here; the
 * calendars screen says so ("on this device"). A stored document is parsed field by field: an unknown
 * slot or a malformed entry is dropped, a malformed document is the defaults.
 */
import { isPaletteSlot, type CalendarPaletteSlot } from './calendar-palette.js'
import { CALENDAR_VIEWS, type CalendarView } from './calendar-types.js'

export interface CalendarPref {
  readonly hidden?: boolean
  readonly slot?: CalendarPaletteSlot
}

export interface CalendarPrefs {
  readonly calendars: Readonly<Record<string, CalendarPref>>
  /** The view the app opens on. */
  readonly view: CalendarView
  /** The phone's month: `compact` (dots and the chosen day's list, the default) or `expanded` (the month fills the screen, chips per day). */
  readonly monthMode: MonthMode
}

export const MONTH_MODES = ['compact', 'expanded'] as const
export type MonthMode = (typeof MONTH_MODES)[number]
export const DEFAULT_MONTH_MODE: MonthMode = 'compact'

function isMonthMode(value: unknown): value is MonthMode {
  return MONTH_MODES.some((mode) => mode === value)
}

export const DEFAULT_CALENDAR_VIEW: CalendarView = 'month'

function isView(value: unknown): value is CalendarView {
  return CALENDAR_VIEWS.some((view) => view === value)
}

export const CALENDAR_PREFS_DEFAULTS: CalendarPrefs = Object.freeze({ calendars: {}, view: DEFAULT_CALENDAR_VIEW, monthMode: DEFAULT_MONTH_MODE })

export function parseCalendarPrefs(raw: unknown): CalendarPrefs {
  if (typeof raw !== 'object' || raw === null) return CALENDAR_PREFS_DEFAULTS
  const rawView = Reflect.get(raw, 'view')
  const view = isView(rawView) ? rawView : DEFAULT_CALENDAR_VIEW
  // A document stored before the mode existed has none: it reads as the default.
  const rawMode = Reflect.get(raw, 'monthMode')
  const monthMode = isMonthMode(rawMode) ? rawMode : DEFAULT_MONTH_MODE
  const calendars = Reflect.get(raw, 'calendars')
  if (typeof calendars !== 'object' || calendars === null) return { calendars: {}, view, monthMode }
  const out: Record<string, CalendarPref> = {}
  for (const [id, entry] of Object.entries(calendars)) {
    if (typeof entry !== 'object' || entry === null) continue
    const hidden = Reflect.get(entry, 'hidden')
    const slot = Reflect.get(entry, 'slot')
    const pref: CalendarPref = {
      ...(hidden === true ? { hidden: true } : {}),
      ...(isPaletteSlot(slot) ? { slot } : {}),
    }
    if (pref.hidden === true || pref.slot !== undefined) out[id] = pref
  }
  return { calendars: out, view, monthMode }
}

/** `prefs` with one calendar's visibility changed; a calendar back at the defaults is not stored. */
export function withHidden(prefs: CalendarPrefs, id: string, hidden: boolean): CalendarPrefs {
  return withPref(prefs, id, { ...prefs.calendars[id], hidden: hidden ? true : undefined })
}

/** `prefs` with one calendar's colour slot changed. */
export function withSlot(prefs: CalendarPrefs, id: string, slot: CalendarPaletteSlot): CalendarPrefs {
  return withPref(prefs, id, { ...prefs.calendars[id], slot })
}

function withPref(prefs: CalendarPrefs, id: string, next: { readonly hidden?: boolean | undefined; readonly slot?: CalendarPaletteSlot | undefined }): CalendarPrefs {
  const calendars = { ...prefs.calendars }
  const pref: CalendarPref = {
    ...(next.hidden === true ? { hidden: true } : {}),
    ...(next.slot !== undefined ? { slot: next.slot } : {}),
  }
  if (pref.hidden === true || pref.slot !== undefined) calendars[id] = pref
  else delete calendars[id]
  return { ...prefs, calendars }
}

export function withView(prefs: CalendarPrefs, view: CalendarView): CalendarPrefs {
  return { ...prefs, view }
}

export function withMonthMode(prefs: CalendarPrefs, monthMode: MonthMode): CalendarPrefs {
  return { ...prefs, monthMode }
}

export function isHidden(prefs: CalendarPrefs, id: string): boolean {
  return prefs.calendars[id]?.hidden === true
}
