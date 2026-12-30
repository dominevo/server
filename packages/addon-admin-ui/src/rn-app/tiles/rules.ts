/** What a tile may do and show, by its state. Pure. */
import type { TileActions, TileState, TileTone } from './types'

/** Nobody knows the value: no number is drawn for it, and nothing is worked out from it. */
export const isBlind = ({ status }: TileState): boolean =>
  status === 'unknown' || status === 'offline'

/** A value of a blind tile is not a value, whatever the data still carries. */
export const knownOf = <T>(state: TileState, value: T | null): T | null =>
  isBlind(state) ? null : value

/**
 * Whether a command may leave the tile now: never over one on its way or one nobody knows the end of,
 * and never from a value that is old.
 */
export const mayCommand = (state: TileState): boolean =>
  state.readOnly !== true &&
  state.stale !== true &&
  !isBlind(state) &&
  state.status !== 'running' &&
  state.status !== 'unsure'

/** A command goes to the question instead where the tile asks first. */
export function commandOf(
  state: TileState,
  onAsk: TileActions['onAsk'],
  ask: Parameters<NonNullable<TileActions['onAsk']>>[0],
  command: (() => void) | undefined,
): (() => void) | undefined {
  if (!mayCommand(state)) return undefined
  if (state.asks !== true) return command
  return onAsk ? () => onAsk(ask) : undefined
}

/** The colour of the icon says the trouble of the tile before it says its kind. */
export function toneOf(state: TileState, tone: TileTone): TileTone {
  if (state.status === 'offline' || state.status === 'unsure') return 'warning'
  if (state.status === 'failed') return 'danger'
  return state.status === 'unknown' ? 'neutral' : tone
}

export const labelOf = (...words: readonly (string | null | undefined)[]): string =>
  words.filter((word) => word !== null && word !== undefined && word !== '').join(', ')
