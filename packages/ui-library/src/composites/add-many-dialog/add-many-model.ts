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
  /** The area the item sits in: the "Area" grouping and the Area filter. */
  readonly group?: string
  /**
   * The area's names from the root to `group` (a floor, then its room): two
   * rooms of one name on different floors are two groups, and the groups sort
   * in tree order. Absent: `group` alone.
   */
  readonly groupPath?: readonly string[]
  /** The location (room, site): the "Location" grouping. */
  readonly location?: string
  /** The kind of item: the Type filter. */
  readonly type?: string
}

/** How the list is grouped: by area, by location, or one flat run. */
export type AddManyGroupBy = 'area' | 'location' | 'none'

/** The ids of `groupIds` that may be ticked or unticked: locked ones are never touched. */
export function setGroupPicked<Id extends AddManyId>(
  picked: readonly Id[],
  groupIds: readonly Id[],
  locked: ReadonlySet<Id>,
  on: boolean,
): readonly Id[] {
  const selectable = groupIds.filter((id) => !locked.has(id))
  if (!on) {
    const drop = new Set<Id>(selectable)
    return picked.filter((id) => !drop.has(id))
  }
  const have = new Set<Id>(picked)
  return [...picked, ...selectable.filter((id) => !have.has(id))]
}

/** The distinct non-empty values of `pick`, sorted. */
export function distinctValues<Id extends AddManyId>(
  items: readonly AddManyItem<Id>[],
  pick: (item: AddManyItem<Id>) => string | undefined,
): readonly string[] {
  const values = new Set<string>()
  for (const item of items) {
    const value = pick(item)
    if (value !== undefined && value !== '') values.add(value)
  }
  return [...values].sort((a, b) => a.localeCompare(b))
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
  readonly groupBy?: AddManyGroupBy
  /** Narrow to one type / one area before grouping; null or absent: all. */
  readonly typeFilter?: string | null
  readonly areaFilter?: string | null
}

/**
 * Suggested devices lead as their own group; everything else is grouped by
 * `group` in first-seen order. A suggested device is listed once.
 */
export function buildListing<Id extends AddManyId>(
  input: AddManyListingInput<Id>,
): readonly AddManyGroup<Id>[] {
  const visible = input.items.filter(
    (item) =>
      matchesSearch(item, input.query) &&
      (input.typeFilter == null || item.type === input.typeFilter) &&
      (input.areaFilter == null || item.group === input.areaFilter),
  )
  const groupBy = input.groupBy ?? 'area'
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
  interface Bucket {
    readonly path: readonly string[]
    readonly items: AddManyItem<Id>[]
  }
  const byGroup = new Map<string, Bucket>()
  for (const item of [...visible].sort(byName)) {
    if (suggestedSet.has(item.id)) continue
    // One flat run has no header: an empty title.
    const path: readonly string[] | null =
      groupBy === 'none'
        ? []
        : groupBy === 'location'
          ? item.location === undefined
            ? null
            : [item.location]
          : (item.groupPath ?? (item.group === undefined ? null : [item.group]))
    const key = path === null ? NO_GROUP_KEY : path.join(PATH_SEPARATOR)
    const bucket = byGroup.get(key)
    if (bucket === undefined) byGroup.set(key, { path: path ?? [], items: [item] })
    else bucket.items.push(item)
  }
  // Named groups first, in tree order; "no area / location" (Other) last.
  const ordered = [...byGroup.entries()].sort(([ka, a], [kb, b]) => {
    if (ka === NO_GROUP_KEY || kb === NO_GROUP_KEY) {
      return ka === NO_GROUP_KEY ? (kb === NO_GROUP_KEY ? 0 : 1) : -1
    }
    return comparePaths(a.path, b.path)
  })
  const lastNames = new Map<string, number>()
  for (const [, bucket] of ordered) {
    const last = bucket.path.at(-1) ?? ''
    lastNames.set(last, (lastNames.get(last) ?? 0) + 1)
  }
  for (const [key, bucket] of ordered) {
    const last = bucket.path.at(-1)
    // Two groups with one name show their chain, so they never read as one.
    const title =
      key === NO_GROUP_KEY
        ? input.ungroupedTitle
        : last !== undefined && (lastNames.get(last) ?? 0) > 1
          ? bucket.path.join(' \u203a ')
          : (last ?? '')
    groups.push({ key, title, items: bucket.items })
  }
  return groups
}

const NO_GROUP_KEY = '\u0000none'
const PATH_SEPARATOR = '\u0001'

function byName<Id extends AddManyId>(a: AddManyItem<Id>, b: AddManyItem<Id>): number {
  return a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id))
}

function comparePaths(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = (a[i] ?? '').localeCompare(b[i] ?? '')
    if (order !== 0) return order
  }
  return a.length - b.length
}
