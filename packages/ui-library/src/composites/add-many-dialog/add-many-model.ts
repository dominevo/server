/**
 * The list `AddManyDialog` draws: search, the suggested run first, the rest
 * grouped. Pure, so the dialog and its spec agree on what is listed.
 */
export type AddManyId = number | string

export interface AddManyItem<Id extends AddManyId = number> {
  readonly id: Id
  readonly name: string
  /** The line under the name (the integration, the room). */
  readonly detail?: string
  /** The group header (an area name); absent items land in {@link AddManyListing.ungroupedTitle}. */
  readonly group?: string
}

export interface AddManyGroup<Id extends AddManyId> {
  readonly key: string
  readonly title: string
  readonly items: readonly AddManyItem<Id>[]
}

export function matchesSearch(item: AddManyItem<AddManyId>, query: string): boolean {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const hay = `${item.name} ${item.detail ?? ''} ${item.group ?? ''}`.toLowerCase()
  return tokens.every((token) => hay.includes(token))
}

export interface AddManyListingInput<Id extends AddManyId> {
  readonly items: readonly AddManyItem<Id>[]
  readonly query: string
  readonly suggestedIds: readonly Id[]
  readonly suggestedTitle: string
  readonly ungroupedTitle: string
}

/**
 * Suggested devices lead as their own group; everything else is grouped by
 * `group` in first-seen order. A suggested device is listed once.
 */
export function buildListing<Id extends AddManyId>(
  input: AddManyListingInput<Id>,
): readonly AddManyGroup<Id>[] {
  const visible = input.items.filter((item) => matchesSearch(item, input.query))
  const suggestedSet = new Set<Id>(input.suggestedIds)
  const suggested = visible.filter((item) => suggestedSet.has(item.id))
  const groups: AddManyGroup<Id>[] = []
  if (suggested.length > 0) {
    groups.push({
      key: '\u0000suggested',
      title: input.suggestedTitle,
      items: suggested,
    })
  }
  const byGroup = new Map<string, AddManyItem<Id>[]>()
  for (const item of visible) {
    if (suggestedSet.has(item.id)) continue
    const title = item.group ?? input.ungroupedTitle
    const list = byGroup.get(title)
    if (list === undefined) byGroup.set(title, [item])
    else list.push(item)
  }
  for (const [title, items] of byGroup) groups.push({ key: title, title, items })
  return groups
}
