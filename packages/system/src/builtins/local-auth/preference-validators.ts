/**
 * Namespace-specific checks a `preferences.put` runs before it stores anything. The hub keeps a
 * preference value opaque by default (`PreferenceValueSchema`); a namespace the hub itself
 * defines a shape for gets ONE named validator here, never an inline `if` in the store.
 */
import {
  WidgetDesignListSchema,
  type PreferenceValue,
  widgetDesignBoundsViolation,
} from '@dominevo/types'

/** Why a namespace's validator refused a value. */
export type PreferenceViolationReason = 'invalid-widget-design' | 'widget-design-bounds'

export interface PreferenceViolation {
  readonly reason: PreferenceViolationReason
  readonly message: string
}

/**
 * How deep a `viewer.widgets` value may nest before it is parsed. A design at the tree's own bound (`WIDGET_MAX_DEPTH`) stays far under it, and one a little
 * over is still parsed and judged by that bound.
 */
export const WIDGETS_MAX_RAW_DEPTH = 64

/** Whether `value` nests deeper than `max`. Level by level, so its depth costs no stack. */
function nestsDeeperThan(value: unknown, max: number): boolean {
  let level: readonly unknown[] = [value]
  for (let depth = 0; depth <= max; depth += 1) {
    level = level.flatMap((entry) =>
      typeof entry === 'object' && entry !== null ? Object.values(entry) : [],
    )
    if (level.length === 0) return false
  }
  return true
}

export type PreferenceValidator = (value: PreferenceValue) => PreferenceViolation | null

/**
 * `viewer.widgets`: every design is a v2 design and inside the tree bounds (depth, nodes, list
 * limit, grid columns), the same rules the shared library enforces on a publish. A value with no
 * `designs` list is another shape of the namespace and is not judged.
 */
export const validateWidgetsPreference: PreferenceValidator = (value) => {
  if (!('designs' in value)) return null
  if (nestsDeeperThan(value, WIDGETS_MAX_RAW_DEPTH)) {
    return {
      reason: 'widget-design-bounds',
      message: 'viewer.widgets: a design is over a bound (too-deep)',
    }
  }
  const list = WidgetDesignListSchema.safeParse(value)
  if (!list.success) {
    const issue = list.error.issues[0]
    return {
      reason: 'invalid-widget-design',
      message: `viewer.widgets: ${issue?.path.join('.') ?? 'value'}: ${issue?.message ?? 'not a v2 design'}`,
    }
  }
  for (const design of list.data.designs) {
    const bound = widgetDesignBoundsViolation(design)
    if (bound !== null) {
      return {
        reason: 'widget-design-bounds',
        message: `viewer.widgets: design ${design.id} is over a bound (${bound})`,
      }
    }
  }
  return null
}

/** The namespaces that carry a validator; every other one stays opaque. */
const VALIDATORS: ReadonlyMap<string, PreferenceValidator> = new Map([
  ['viewer.widgets', validateWidgetsPreference],
])

export function preferenceViolationOf(
  namespace: string,
  value: PreferenceValue,
): PreferenceViolation | null {
  return VALIDATORS.get(namespace)?.(value) ?? null
}
