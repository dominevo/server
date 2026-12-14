/**
 * Form visibility: whether a field shows (`showWhen`), and the read-only
 * context a tab's form may consult to decide it. Platform-free (no DOM).
 */
import type { ConfigField, ConfigFieldWithValue, ConfigSectionWithValues } from '@dominevo/types'

// showWhen evaluation
// ---------------------------------------------------------------------------

/**
 * Resolve a `ConfigCondition` against the form's flat values bag and the
 * sibling-field list (used to recover schema defaults when the
 * referenced field hasn't been touched yet). Returns `true` for fields
 * with no `showWhen` — i.e. always visible — and for fields whose
 * condition is missing a recognised operator (forward-compat: a future
 * operator added to `ConfigCondition` won't accidentally hide every
 * field on older clients).
 *
 * Exported so callers (FormBuilder section renderer, future
 * sub-tab visibility checks, …) can pre-evaluate which fields would be
 * rendered without instantiating a React subtree.
 */
export function isFieldVisible(
  field: ConfigField,
  values: Record<string, unknown>,
  allFields?: readonly ConfigField[],
): boolean {
  if (!('showWhen' in field) || !field.showWhen) return true
  const condition = field.showWhen
  const rawCondVal = values[condition.field]
  const condField = allFields?.find(
    (f): f is ConfigField & { key: string } => 'key' in f && f.key === condition.field,
  )
  const condDefault = condField && 'default' in condField ? condField.default : undefined
  const condVal = rawCondVal !== undefined ? rawCondVal : condDefault

  if (condition.equals !== undefined) return condVal === condition.equals
  if (condition.notEquals !== undefined) return condVal !== condition.notEquals
  if (condition.in !== undefined) return condition.in.includes(condVal)
  if (condition.notIn !== undefined) return !condition.notIn.includes(condVal)
  if (condition.includes !== undefined) {
    return Array.isArray(condVal) && condVal.includes(condition.includes)
  }
  if (condition.notIncludes !== undefined) {
    return !Array.isArray(condVal) || !condVal.includes(condition.notIncludes)
  }
  return true
}

/**
 * Values the Config form may READ, but not edit, to decide what to show.
 *
 * A device's settings arrive as one aggregate that the page splits into tabs.
 * A field's `showWhen` can name a key that belongs to ANOTHER tab: the frame-diff
 * analyzer's tuning (Config -> Motion) is gated on `motionSources`, which lives
 * in Detection pipeline. A form only knows the values of its own sections, and an
 * absent key reads as "not selected" -- so those knobs were hidden on every
 * camera, including the ones whose analyzer is the motion source.
 *
 * This walks the WHOLE aggregate (not the tab's slice) and returns each leaf
 * field's effective value (stored value, else its schema default). The result
 * is passed to the form as `visibilityContext`: it feeds `showWhen` only and
 * never reaches the save controller, so a context key cannot become an edit.
 */

function collect(fields: readonly ConfigFieldWithValue[], out: Record<string, unknown>): void {
  for (const field of fields) {
    if (field.type === 'group') {
      collect(field.fields, out)
      continue
    }
    if (field.type === 'sub-tabs') {
      for (const tab of field.tabs) collect(tab.fields, out)
      continue
    }
    if (!('value' in field)) continue
    const effective = field.value !== undefined ? field.value : field.default
    if (effective !== undefined) out[field.key] = effective
  }
}

export function buildVisibilityContext(
  sections: readonly ConfigSectionWithValues[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const section of sections) collect(section.fields, out)
  return out
}
