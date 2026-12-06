/**
 * rule-sections — the viewer's projection of the shared rule-kind model that is
 * still read here: the condition-group heading order. Pure, RN-free.
 */

// ── Condition groups ────────────────────────────────────────────────

/**
 * Condition-group headings in authoring order — the ADMIN's order, adopted.
 *
 * The two surfaces had drifted (the viewer put `occupancy` and `audio` before
 * `package`, the admin after), which is a small thing that costs an operator
 * the ability to find the same field twice. The admin's is kept because it is
 * the one the larger surface teaches.
 */
export const NC_CONDITION_GROUP_ORDER: readonly string[] = [
  // First: on a `system-event` rule this is the ONLY group that applies, and it
  // is the rule's whole subject rather than a narrowing of one.
  'system',
  'scope',
  'class',
  'zones',
  'quality',
  'label',
  'device',
  'package',
  'occupancy',
  'audio',
  'schedule',
]

/** The only thing grouping reads — deliberately `string`-typed, because the
 *  catalog arrives at runtime from a server that may be newer than this build. */
export interface GroupedDescriptor {
  readonly group: string
}

/**
 * The group ids to render, in order, for the descriptors actually present.
 *
 * Known groups first in authoring order; a group the catalog introduces that
 * this build has never heard of is APPENDED (first-appearance order) rather than
 * dropped. The previous implementation filtered the KNOWN list, so a new
 * server-side group rendered nothing at all — the same silent-drop failure the
 * served catalog exists to prevent.
 */
export function orderedConditionGroups(
  descriptors: readonly GroupedDescriptor[],
): readonly string[] {
  const present = new Set(descriptors.map((descriptor) => descriptor.group))
  const ordered = NC_CONDITION_GROUP_ORDER.filter((id) => present.has(id))
  const known = new Set(NC_CONDITION_GROUP_ORDER)
  const extra: string[] = []
  for (const descriptor of descriptors) {
    if (known.has(descriptor.group) || extra.includes(descriptor.group)) continue
    extra.push(descriptor.group)
  }
  return [...ordered, ...extra]
}

/**
 * The heading a condition group falls back to when the phone has no word for
 * it — a group the hub added after this build. Never the raw i18n key: the id
 * with its first letter capitalised (`quality` → "Quality"). The catalog
 * carries no per-group label, so there is no server string to prefer.
 */
export function conditionGroupLabelFallback(groupId: string): string {
  return groupId.charAt(0).toUpperCase() + groupId.slice(1)
}
