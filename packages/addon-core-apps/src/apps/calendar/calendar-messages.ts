/**
 * calendar-messages — which sentence a refused write gets. Literal keys, so the i18n guard sees each one.
 */
import type { CalendarPaletteSlot } from './calendar-palette.js'
import type {
  CalendarEntry,
  CalendarMoveLoss,
  CalendarMoveRefusalReason,
  CalendarWriteRefusal,
} from './calendar-types.js'

export const REFUSAL_KEYS: Readonly<Record<CalendarWriteRefusal, string>> = {
  'read-only': 'v2.calendarApp.refusal.read-only',
  'not-found': 'v2.calendarApp.refusal.not-found',
  unsupported: 'v2.calendarApp.refusal.unsupported',
  invalid: 'v2.calendarApp.refusal.invalid',
  'source-unavailable': 'v2.calendarApp.refusal.source-unavailable',
  'source-failed': 'v2.calendarApp.refusal.source-failed',
}

/** The word a colour slot goes by in the colour sheet. */
export const PALETTE_LABEL_KEYS: Readonly<Record<CalendarPaletteSlot, string>> = {
  primary: 'v2.calendarApp.palette.primary',
  info: 'v2.calendarApp.palette.info',
  success: 'v2.calendarApp.palette.success',
  warning: 'v2.calendarApp.palette.warning',
  favourite: 'v2.calendarApp.palette.favourite',
  danger: 'v2.calendarApp.palette.danger',
  live: 'v2.calendarApp.palette.live',
  stationary: 'v2.calendarApp.palette.stationary',
}

/** The word a calendar's source goes by. */
export const SOURCE_KEYS: Readonly<Record<CalendarEntry['source'], string>> = {
  ha: 'v2.calendarApp.source.ha',
  addon: 'v2.calendarApp.source.addon',
  imported: 'v2.calendarApp.source.imported',
}

/** What a copy into another calendar does not keep. */
export const LOSS_KEYS: Readonly<Record<CalendarMoveLoss, string>> = {
  guests: 'v2.calendarApp.move.loss.guests',
  reminders: 'v2.calendarApp.move.loss.reminders',
  attachments: 'v2.calendarApp.move.loss.attachments',
  'video-link': 'v2.calendarApp.move.loss.video-link',
  private: 'v2.calendarApp.move.loss.private',
  free: 'v2.calendarApp.move.loss.free',
  colour: 'v2.calendarApp.move.loss.colour',
}
const LOSS_UNKNOWN_KEY = 'v2.calendarApp.move.loss.unknown'
const LOSS_KEY_BY_NAME: ReadonlyMap<string, string> = new Map(Object.entries(LOSS_KEYS))

/** The sentence part for a loss; a value this app does not know is still named, generically. */
export function lossKey(loss: string): string {
  return LOSS_KEY_BY_NAME.get(loss) ?? LOSS_UNKNOWN_KEY
}

/** Why a move was refused. Every reason has its own text; a reason this app does not know gets the plain one. */
export const MOVE_REFUSAL_KEYS: Readonly<Record<CalendarMoveRefusalReason, string>> = {
  ...REFUSAL_KEYS,
  recurring: 'v2.calendarApp.move.refusal.recurring',
  'series-not-movable': 'v2.calendarApp.move.refusal.series-not-movable',
  'not-organizer': 'v2.calendarApp.move.refusal.not-organizer',
  'would-lose': 'v2.calendarApp.move.refusal.would-lose',
}
const MOVE_REFUSAL_UNKNOWN_KEY = 'v2.calendarApp.move.refusal.unknown'

const MOVE_REFUSAL_KEY_BY_NAME: ReadonlyMap<string, string> = new Map(
  Object.entries(MOVE_REFUSAL_KEYS),
)

export function moveRefusalKey(reason: string): string {
  return MOVE_REFUSAL_KEY_BY_NAME.get(reason) ?? MOVE_REFUSAL_UNKNOWN_KEY
}
