import {
  isStreamValueKind,
  type MediaValuesReach,
  type StreamValueKind,
  type StreamValueRefusal,
} from '@dominevo/types'

/** The kinds this hub sends on a stream. Every other kind it knows is `not-available`. */
export const SERVED_VALUE_KINDS = [
  'boxes',
  'motion',
  'audioLevel',
] as const satisfies readonly StreamValueKind[]
export type ServedValueKind = (typeof SERVED_VALUE_KINDS)[number]

export function isServedValueKind(kind: string): kind is ServedValueKind {
  return SERVED_VALUE_KINDS.some((served) => served === kind)
}

/** A kind that is not given, and why. */
export interface ValueKindRefused {
  readonly kind: string
  readonly reason: StreamValueRefusal
}

/** What a stream gets of the kinds it asked for. */
export interface ValuesAnswer {
  readonly given: readonly ServedValueKind[]
  readonly refused: readonly ValueKindRefused[]
}

/**
 * Which of the kinds a stream asked for it is given (D1354). The only judge is the stamp the hub
 * wrote on the connection: nothing the page sends widens it.
 *
 * A caller who may not read the values of the camera is told `not-allowed` for every kind there is,
 * before whether this hub produces it is looked at: the answer does not say what exists. A word
 * that is no kind at all is `unknown-kind` for everybody, which says nothing about a camera.
 *
 * @param reach `null`: the hub wrote no whole stamp of values, so this connection reads none.
 */
export function judgeValues(
  asked: readonly string[],
  camera: number,
  reach: MediaValuesReach | null,
): ValuesAnswer {
  const allowed = reach?.events.has(camera) === true
  const kinds = [...new Set(asked)]
  const refusalOf = (kind: string): StreamValueRefusal | null => {
    if (!isStreamValueKind(kind)) return 'unknown-kind'
    if (!allowed) return 'not-allowed'
    return isServedValueKind(kind) ? null : 'not-available'
  }
  return {
    given: kinds.filter(isServedValueKind).filter((kind) => refusalOf(kind) === null),
    refused: kinds.flatMap((kind) => {
      const reason = refusalOf(kind)
      return reason === null ? [] : [{ kind, reason }]
    }),
  }
}
