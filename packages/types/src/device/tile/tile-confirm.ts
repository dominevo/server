/**
 * What a control's own question becomes on a surface that takes a {@link TileConfirm}: a level of a
 * widget and the row of a tile (planning#1422). The hero names its questions in its own words
 * (`HeroConfirmSchema`), and only some of them have a tile word. This is the one place that maps
 * them: a question with no tile word opens the device, it never turns into "no question" (but the
 * `press` of a motorised door, {@link DOOR_RUNS_AT_ONE_TAP}).
 */
import type { TileIdentity } from './tile-identity.js'
import { TILE_GUARDED_COVER_ROLES } from './tile-sources.js'
import { type TileConfirm, TileConfirmSchema } from './tile-vocabulary.js'

/** How a control runs from a surface that cannot ask by itself. */
export interface ControlAsk {
  /** The question the opened device (or the client) asks; `null` = none it has a word for. */
  readonly confirm: TileConfirm | null
  /** The control asks and no tile word says what: it opens the device and never runs from here. */
  readonly opensDevice: boolean
}

const RUNS: ControlAsk = { confirm: null, opensDevice: false }

/**
 * A motorised door asks on its page and in a list, and still runs at one tap from a tile, a row and
 * a widget: the operator has not decided yet. `false` makes its buttons open the device and takes
 * its position out of the widgets.
 */
const DOOR_RUNS_AT_ONE_TAP: boolean = true

const isDoor = (identity: TileIdentity): boolean =>
  identity.kind === 'cover' && identity.role === 'door'

const isGarageOrGate = (identity: TileIdentity): boolean =>
  identity.kind === 'cover' && TILE_GUARDED_COVER_ROLES.includes(identity.role)

/** The words installed apps, widgets and the Watch already know for the two movements of a garage or a gate. */
function garageWordOf(controlId: string): TileConfirm | null {
  if (controlId === 'cover.open') return 'garage-open'
  return controlId === 'cover.close' ? 'garage-close' : null
}

/** What the control `controlId` of this device asks, from the word the hero gave it (`null` = nothing). */
export function controlAskOf(
  identity: TileIdentity,
  controlId: string,
  word: string | null,
): ControlAsk {
  if (word === null) return RUNS
  if (word === 'press' && isDoor(identity) && DOOR_RUNS_AT_ONE_TAP) return RUNS
  const confirm =
    (isGarageOrGate(identity) ? garageWordOf(controlId) : null) ??
    TileConfirmSchema.safeParse(word).data ??
    null
  return { confirm, opensDevice: confirm === null }
}

/**
 * Whether a widget may move this device by a number (a position, a tilt). A slider carries ONE
 * command for both its directions, and a tile word names only a full opening or closing, so the
 * question of a garage or a gate has no true word there: the slider is not offered
 * and the value is only shown.
 */
export function widgetMovesByNumber(identity: TileIdentity): boolean {
  return !isGarageOrGate(identity) && (!isDoor(identity) || DOOR_RUNS_AT_ONE_TAP)
}
