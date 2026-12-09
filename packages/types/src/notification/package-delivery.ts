/**
 * A parcel is told by `delivery: 'package-event'` (with a `packagePhase`), never
 * by the class `package` on an `immediate` / `track-end` rule: the pipeline does
 * not raise that class on a track, so such a rule can never fire.
 *
 * The ONE statement of the problem, read by the hub's save guard, the loader's
 * warning and the MCP questionnaire.
 */
const TRACK_DELIVERIES: ReadonlySet<string> = new Set(['immediate', 'track-end'])

export interface NcPackageDeliverySubject {
  readonly delivery: string
  readonly conditions: { readonly classes?: readonly string[] }
}

/** The refusal in words, or `null` when the rule is not a parcel class on a track delivery. */
export function ncPackageDeliveryProblem(rule: NcPackageDeliverySubject): string | null {
  if (!TRACK_DELIVERIES.has(rule.delivery)) return null
  if (!(rule.conditions.classes ?? []).some((name) => name.trim().toLowerCase() === 'package'))
    return null
  return `a parcel is told by delivery "package-event" (with packagePhase), not by the class "package" with delivery "${rule.delivery}": such a rule can never fire`
}
