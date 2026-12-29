/**
 * recognition-scope — pure, RN-free helpers for the two conditions whose EMPTY
 * list is an authored value rather than an absence: `identities` (known faces)
 * and `plates` (known plates), and the question the grouping hints ask of them
 * ({@link ruleHasRecognitionScope}).
 *
 * THE DISTINCTION IS SEMANTIC, and every generic "is this empty" path in the
 * editor gets it wrong by default:
 *
 * | state | `identities` | `plates` |
 * | --- | --- | --- |
 * | off | absent | absent |
 * | any known | `[]` | `{ values: [] }` |
 * | specific | `['<uuid>', …]` | `{ values: ['AB123CD', …] }` |
 *
 * `isConditionValueEmpty` answers "empty" for BOTH the first two, so the save
 * path used to collapse "only people I know" into "anybody" and "any readable
 * plate" into "any vehicle at all" — a rule that quietly widened itself every
 * time it was opened on a phone. `isAuthoredEmptyScope`
 * (`@dominevo/types`, shared with the admin editor) is the exception those paths
 * consult; nothing else may special-case these keys.
 *
 * The faces are drawn by the scope field since 2026-10-01 (an empty Only list
 * is "any known face" — `identityScopeDraftOf` in `rule-scope-form.ts`); the
 * plate widget still reads its three states from here.
 */
import type { NcConditions, NcPlateMatcher } from './nc-wire.js'

/** The three authorable states of a recognition scope. */
export type NcRecognitionMode = 'off' | 'anyKnown' | 'specific'

/** The modes in the order the segmented control offers them. */
export const NC_RECOGNITION_MODES: readonly NcRecognitionMode[] = ['off', 'anyKnown', 'specific']

/** Narrow a raw segment value to a mode (no cast). */
export function parseRecognitionMode(value: string): NcRecognitionMode | undefined {
  return NC_RECOGNITION_MODES.find((mode) => mode === value)
}

// ── plates: NcPlateMatcher | undefined ──────────────────────────────────────

/** The hub's default fuzzy tolerance when the matcher does not say. */
export const NC_PLATE_MAX_DISTANCE_DEFAULT = 1
export const NC_PLATE_MAX_DISTANCE_MIN = 0
export const NC_PLATE_MAX_DISTANCE_MAX = 3

/** Which of the three states a `plates` value represents. */
export function plateScopeMode(value: NcPlateMatcher | undefined): NcRecognitionMode {
  if (value === undefined) return 'off'
  return value.values.length === 0 ? 'anyKnown' : 'specific'
}

/** The `plates` value for a mode, preserving the plate list and the tolerance. */
export function plateScopeValue(
  mode: NcRecognitionMode,
  values: readonly string[],
  maxDistance: number,
): NcPlateMatcher | undefined {
  if (mode === 'off') return undefined
  if (mode === 'anyKnown') return { values: [], maxDistance }
  return { values: [...values], maxDistance }
}

// ── does the rule depend on a NAME? ─────────────────────────────────────────

/**
 * Does the rule's match depend on RECOGNITION — a face or plate scope?
 *
 * PRESENT, not non-empty: an empty identity list is "only known faces" and
 * waits for a name like a named one. Read by the two "Immediate, grouped"
 * hints (D692): plain Immediate fires only if the name is already known, and a
 * grouped rule drops a subject not recognised within its window.
 */
export function ruleHasRecognitionScope(conditions: NcConditions): boolean {
  return conditions.identities !== undefined || conditions.plates !== undefined
}
