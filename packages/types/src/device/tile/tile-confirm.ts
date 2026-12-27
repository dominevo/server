/**
 * What a control's own question becomes on a surface that takes a {@link TileConfirm}: a level of a
 * widget and the row of a tile (planning#1422). The hero names its questions in its own words
 * (`HeroConfirmSchema`), and only some of them have a tile word. This is the one place that maps
 * them: a question with no tile word opens the device, it never turns into "no question".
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

/** A garage, a gate or a motorised door ({@link TILE_GUARDED_COVER_ROLES}). */
const isWayIn = (identity: TileIdentity): boolean =>
  identity.kind === 'cover' && TILE_GUARDED_COVER_ROLES.includes(identity.role)

/**
 * The question of the two movements of a way in. A gate and a door take the garage's words: they are
 * the ones installed apps, widgets and the Watch know.
 */
function garageWordOf(controlId: string): TileConfirm | null {
  if (controlId === 'cover.open') return 'garage-open'
  return controlId === 'cover.close' ? 'garage-close' : null
}

/**
 * The way out of an armed panel: its control names no question, while the main action of the tile
 * asks one (`tile-look.ts`). Both do the same thing, so both ask.
 */
const isDisarm = (identity: TileIdentity, controlId: string): boolean =>
  identity.kind === 'alarm' && controlId === 'alarm.disarm'

/** What the control `controlId` of this device asks, from the word the hero gave it (`null` = nothing). */
export function controlAskOf(
  identity: TileIdentity,
  controlId: string,
  word: string | null,
): ControlAsk {
  if (isDisarm(identity, controlId)) return { confirm: 'disarm', opensDevice: false }
  if (word === null) return RUNS
  const confirm =
    (isWayIn(identity) ? garageWordOf(controlId) : null) ??
    TileConfirmSchema.safeParse(word).data ??
    null
  return { confirm, opensDevice: confirm === null }
}

/**
 * Whether a widget may move this device by a number (a position, a tilt). A slider carries ONE
 * command for both its directions, and a tile word names only a full opening or closing, so the
 * question of a garage, a gate or a door has no true word there: the slider is not offered
 * and the value is only shown.
 */
export function widgetMovesByNumber(identity: TileIdentity): boolean {
  return !isWayIn(identity)
}
