/**
 * The smart device picker's decisions — search, groups, per-group bulk
 * actions, the chip overflow and the bounded render — with no UI in it.
 *
 * One picker replaces every long device checklist in the notification editors
 * (a rule's devices, a system rule's include/exclude, the timelapse and digest
 * cameras, the alarm's non-blocking openings). A checklist of 293 rows on the
 * admin, and of every camera on a phone, took the whole screen to say "two
 * devices"; the picker shows the selection as chips and opens a searchable,
 * grouped list only to change it.
 *
 * Since D637 the same model also serves the system family's node and package
 * pickers, keyed by string: every item and function is generic over
 * {@link PickerId}, and a device picker is simply `PickerItem<number>`.
 *
 * It has to hold at HUNDREDS of devices of ONE type (a fleet of HA sensors),
 * which is what shapes it:
 *
 *  - search is a debounced, case-insensitive AND over name, room, type,
 *    container and id — "sala temp" finds the living-room thermometer among
 *    nine "Temperatura";
 *  - the DEVICE picker groups by what the operator chose at the top of the
 *    list — area (default), location, or nothing
 *    ({@link groupPickerDevicesBy}); the node and package pickers keep
 *    (type, liveness) groups;
 *  - (type, room) groups, where they are still used — and any group bigger than
 *    {@link PICKER_GROUP_COLLAPSE_AT} starts COLLAPSED unless a search is
 *    running or it holds a selected device — a collapsed header still says how
 *    many it holds and offers select-all / clear;
 *  - the list is rendered in bounded pieces ({@link pageRows} for a capped
 *    render with "show N more"; a virtualised list sizes itself from
 *    {@link PICKER_WINDOW});
 *  - the list can be NARROWED by search plus Type / Area / Location filters
 *    ({@link applyPickerFilters}); "Reset filters" clears those and leaves
 *    "Group by" alone ({@link resetPickerFilters}, D697);
 *  - the chips show at most {@link PICKER_CHIP_LIMIT} and a "+N more".
 *
 * It reads NOTHING. It filters the list the caller already holds; an id the
 * list lacks is the caller's to resolve (`device-selection.ts`), which is also
 * where D315 and D49 live.
 *
 * THREE BYTE-IDENTICAL COPIES: `viewer/src/components/notifications/
 * device-picker-model.ts` (viewer), `packages/addon-post-analysis/src/rn-app/
 * form/device-picker-model.ts` (the notification editor's React Native bundle)
 * and this file, for the reason `device-selection.ts` has two.
 * `scripts/check-device-selection-in-sync.ts` fails the commit when
 * they differ. No `toSorted` here: the viewer runs on Hermes.
 */

/** What a picker item is keyed by: a device id, or a node id / package name (D637). */
export type PickerId = number | string

/** One item as the picker lists it. */
export interface PickerItem<Id extends PickerId> {
  readonly id: Id
  readonly name: string
  /** Groups by this (`DeviceType`, node role, package kind); absent groups under "no type". */
  readonly type?: string
  /** The second grouping axis (room, liveness); absent or null groups under "none". */
  readonly location?: string | null
  /**
   * A second line — the container a child device belongs to, a node's id, a
   * version. When unset and {@link parentDeviceId} is set, the picker fills
   * this with `in <parent>` from the same listing.
   */
  readonly detail?: string
  /**
   * Hub/container this device is attached to. Number ids only; the picker
   * resolves the name from the same `devices` list (see `device-parent.ts`).
   */
  readonly parentDeviceId?: number | null
  /** The area the device sits in (planning#961); absent or null: in no area. */
  readonly areaId?: string | null
}

/** One device as the picker lists it. */
export type PickerDevice = PickerItem<number>

/** Numbers numerically, anything else by its text — the name tie-break. */
function compareIds(a: PickerId, b: PickerId): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b))
}

/** How long the search waits after the last keystroke. */
export const PICKER_SEARCH_DEBOUNCE_MS = 200
/** A group with more devices than this starts collapsed (unless searching). */
export const PICKER_GROUP_COLLAPSE_AT = 8
/** How many selected chips are drawn before "+N more". */
export const PICKER_CHIP_LIMIT = 6
/** Rows a capped render draws per "show more". */
export const PICKER_PAGE_SIZE = 60
/** Rows a virtualised list renders per batch and initially. */
export const PICKER_WINDOW = 30

/** Everything a query can match on, lower-cased. */
export function pickerSearchText(device: PickerItem<PickerId>): string {
  const parts = [device.name, device.location ?? '', device.type ?? '', device.detail ?? '']
  return `${parts.join(' ')} ${String(device.id)}`.toLowerCase()
}

/** The query's tokens; empty for a blank query. */
export function pickerQueryTokens(query: string): readonly string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0)
}

/** Devices matching EVERY token. A blank query keeps the list as it is. */
export function filterPickerDevices<Id extends PickerId>(
  devices: readonly PickerItem<Id>[],
  query: string,
): readonly PickerItem<Id>[] {
  const tokens = pickerQueryTokens(query)
  if (tokens.length === 0) return devices
  return devices.filter((device) => {
    const hay = pickerSearchText(device)
    return tokens.every((token) => hay.includes(token))
  })
}

/**
 * What a "Group by" group is named after. Absent on the (type, room) groups
 * the node and package pickers still use.
 */
export type PickerGroupHeading =
  | {
      readonly kind: 'area'
      readonly label: string
      /** The ancestors, root first ("Casa › Piano terra"); null for a root area. */
      readonly path: string | null
    }
  | { readonly kind: 'location'; readonly label: string }
  | { readonly kind: 'no-area' }
  | { readonly kind: 'no-location' }

/** One (type, room) group — or, under "Group by", one area or location. */
export interface PickerGroup<Id extends PickerId = number> {
  readonly key: string
  readonly type: string | null
  readonly location: string | null
  readonly devices: readonly PickerItem<Id>[]
  /** Counts {@link groupMembers}: the whole subtree of an area group. */
  readonly selectedCount: number
  readonly heading?: PickerGroupHeading
  /**
   * An AREA group: every listed device in the area and its sub-areas (the group
   * itself draws only `devices`, the ones directly in it). Absent: `devices`.
   */
  readonly members?: readonly PickerItem<Id>[]
}

/** What the group's All / Clear act on, and what its count says. */
export function groupMembers<Id extends PickerId>(
  group: PickerGroup<Id>,
): readonly PickerItem<Id>[] {
  return group.members ?? group.devices
}

function compareNullableLast(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a.localeCompare(b)
}

function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === '' ? null : value
}

/** The key a group is remembered by (collapsed / expanded). */
export function pickerGroupKey(type: string | null, location: string | null): string {
  return `${type ?? ''}|${location ?? ''}`
}

/** A group while it is being filled. */
interface PickerBucket<Id extends PickerId> {
  readonly type: string | null
  readonly location: string | null
  readonly devices: PickerItem<Id>[]
}

/** Group by type, then room; both ascending, "none" last; devices by name. */
export function groupPickerDevices<Id extends PickerId>(
  devices: readonly PickerItem<Id>[],
  selected: readonly Id[],
): readonly PickerGroup<Id>[] {
  const picked = new Set<Id>(selected)
  const buckets = new Map<string, PickerBucket<Id>>()
  for (const device of devices) {
    const type = blankToNull(device.type)
    const location = blankToNull(device.location)
    const key = pickerGroupKey(type, location)
    const bucket = buckets.get(key)
    if (bucket === undefined) buckets.set(key, { type, location, devices: [device] })
    else bucket.devices.push(device)
  }
  const groups: PickerGroup<Id>[] = []
  for (const [key, bucket] of buckets) {
    const sorted = [...bucket.devices].sort(
      (a, b) => a.name.localeCompare(b.name) || compareIds(a.id, b.id),
    )
    groups.push({
      key,
      type: bucket.type,
      location: bucket.location,
      devices: sorted,
      selectedCount: sorted.filter((device) => picked.has(device.id)).length,
    })
  }
  return groups.sort(
    (a, b) => compareNullableLast(a.type, b.type) || compareNullableLast(a.location, b.location),
  )
}

/**
 * Whether a group is open. The operator's own toggle wins; otherwise a small
 * group is open, a big one is closed — unless a search is running (the result
 * IS what they asked to see) or it holds a selected device.
 */
export function isGroupExpanded<Id extends PickerId>(
  group: PickerGroup<Id>,
  toggles: ReadonlyMap<string, boolean>,
  searching: boolean,
): boolean {
  const own = toggles.get(group.key)
  if (own !== undefined) return own
  if (searching || group.selectedCount > 0) return true
  return group.devices.length <= PICKER_GROUP_COLLAPSE_AT
}

/** One row of the flattened list: a group header, or a device under it. */
export type PickerRow<Id extends PickerId = number> =
  | {
      readonly kind: 'header'
      readonly key: string
      readonly group: PickerGroup<Id>
      readonly expanded: boolean
    }
  | {
      readonly kind: 'device'
      readonly key: string
      readonly device: PickerItem<Id>
      readonly groupKey: string
      readonly selected: boolean
    }

/** The groups as ONE list of rows — what a virtualised list renders. */
export function flattenPickerRows<Id extends PickerId>(
  groups: readonly PickerGroup<Id>[],
  selected: readonly Id[],
  toggles: ReadonlyMap<string, boolean>,
  searching: boolean,
): readonly PickerRow<Id>[] {
  const picked = new Set<Id>(selected)
  const rows: PickerRow<Id>[] = []
  for (const group of groups) {
    const expanded = isGroupExpanded(group, toggles, searching)
    rows.push({ kind: 'header', key: `h:${group.key}`, group, expanded })
    if (!expanded) continue
    for (const device of group.devices) {
      rows.push({
        kind: 'device',
        key: `d:${String(device.id)}`,
        device,
        groupKey: group.key,
        selected: picked.has(device.id),
      })
    }
  }
  return rows
}

/** Tick or untick one id. The order of the rest is kept. */
export function togglePickerDevice<Id extends PickerId>(value: readonly Id[], id: Id): Id[] {
  return value.includes(id) ? value.filter((v) => v !== id) : [...value, id]
}

/** Add every device of the group (only the ones the current search shows). */
export function selectPickerGroup<Id extends PickerId>(
  value: readonly Id[],
  group: PickerGroup<Id>,
): Id[] {
  const next = [...value]
  const have = new Set<Id>(value)
  for (const device of groupMembers(group)) {
    if (!have.has(device.id)) next.push(device.id)
  }
  return next
}

/** Remove every device of the group; ids outside it are untouched. */
export function clearPickerGroup<Id extends PickerId>(
  value: readonly Id[],
  group: PickerGroup<Id>,
): Id[] {
  const drop = new Set<Id>(groupMembers(group).map((device) => device.id))
  return value.filter((id) => !drop.has(id))
}

/** The chips to draw, and how many are behind "+N more". */
export interface ChipOverflow<T> {
  readonly shown: readonly T[]
  readonly hidden: number
}

export function chipOverflow<T>(items: readonly T[], expanded: boolean): ChipOverflow<T> {
  if (expanded || items.length <= PICKER_CHIP_LIMIT) return { shown: items, hidden: 0 }
  return { shown: items.slice(0, PICKER_CHIP_LIMIT), hidden: items.length - PICKER_CHIP_LIMIT }
}

/** A capped render: the first `shown` rows, and how many are left. */
export interface PickerPage<Id extends PickerId = number> {
  readonly rows: readonly PickerRow<Id>[]
  readonly remaining: number
}

export function pageRows<Id extends PickerId>(
  rows: readonly PickerRow<Id>[],
  shown: number,
): PickerPage<Id> {
  const count = Math.max(0, Math.min(rows.length, shown))
  return { rows: rows.slice(0, count), remaining: rows.length - count }
}

// ── Group by: Area (default) / Location / None — the DEVICE picker only ──────
//
// Areas form a tree (planning#961). A device sits under the heading of its OWN
// area, with the ancestors as secondary text ("Casa › Piano terra"); every
// ancestor of a listed device also gets a heading, whose All / Clear act on the
// whole subtree. The tree itself (inclusion, the chain to the root) is
// `areaIncludes` / `areaPath` in `@dominevo/types`: this file imports nothing so
// the viewer can carry a byte-identical copy, and the caller hands the two walks
// in with the read ({@link PickerAreasRead}). The node and package pickers keep
// their own (type, liveness) groups and have no "Group by" at all.

/** How the device picker groups its list. */
export type PickerGroupBy = 'area' | 'location' | 'none'

/** The modes, in the order the control draws them. */
export const PICKER_GROUP_BY_MODES: readonly PickerGroupBy[] = ['area', 'location', 'none']

/** What an operator who never chose gets. */
export const PICKER_DEFAULT_GROUP_BY: PickerGroupBy = 'area'

/** A stored choice; anything unreadable (a retired `zone` included) is the default. */
export function parsePickerGroupBy(raw: unknown): PickerGroupBy {
  return raw === 'area' || raw === 'location' || raw === 'none' ? raw : PICKER_DEFAULT_GROUP_BY
}

/** One area as the picker names it. */
export interface PickerArea {
  readonly id: string
  readonly name: string
  readonly parentId: string | null
}

/** An answered area list and the two tree walks over it (`areaIncludes`, `areaPath`). */
export interface PickerAreaTree {
  readonly areas: readonly PickerArea[]
  /** The area and every descendant; an unknown id includes nothing. */
  readonly includes: (areaId: string) => ReadonlySet<string>
  /** The chain from the root down to the area, root first; unknown id: `[]`. */
  readonly path: (areaId: string) => readonly PickerArea[]
}

/** The area read, with whether it ANSWERED (D315). */
export type PickerAreasRead =
  | ({ readonly state: 'answered' } & PickerAreaTree)
  | { readonly state: 'pending' }
  | { readonly state: 'failed' }

/** Why Area mode is grouping by location instead. */
export type PickerAreasFallback = 'pending' | 'failed'

/** An answered read with no areas, for the pickers that have none. */
export const PICKER_NO_AREAS: PickerAreasRead = {
  state: 'answered',
  areas: [],
  includes: () => new Set<string>(),
  path: () => [],
}

/** The folded key a location label groups and filters by. */
export function pickerLocationKey(label: string): string {
  return label.trim().toLowerCase()
}

/** The picker's groups under one "Group by" mode. */
export interface PickerGrouping<Id extends PickerId = number> {
  /** The mode the groups ARE — `location` when Area could not be honoured. */
  readonly groupBy: PickerGroupBy
  /** Set when Area mode fell back to location: the area read had not answered. */
  readonly fallback: PickerAreasFallback | null
  /** One headerless list (None): no group to expand, select or clear. */
  readonly flat: boolean
  readonly groups: readonly PickerGroup<Id>[]
}

/** A "Group by" group while it is being filled. */
interface HeadedBucket<Id extends PickerId> {
  readonly heading: PickerGroupHeading
  /** Where the group sorts: named groups first, then the "no" groups. */
  readonly rank: number
  /** The area's names from the root: the tree order of the groups. */
  readonly chain: readonly string[]
  readonly devices: PickerItem<Id>[]
  readonly members: PickerItem<Id>[]
}

const NO_AREA_RANK = 1
const NO_LOCATION_RANK = 2

function byName<Id extends PickerId>(a: PickerItem<Id>, b: PickerItem<Id>): number {
  return a.name.localeCompare(b.name) || compareIds(a.id, b.id)
}

/** Siblings by name, a parent before its children. */
function compareChains(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length)
  for (let i = 0; i < shared; i++) {
    const order = (a[i] ?? '').localeCompare(b[i] ?? '')
    if (order !== 0) return order
  }
  return a.length - b.length
}

function newBucket<Id extends PickerId>(
  heading: PickerGroupHeading,
  rank: number,
  chain: readonly string[],
): HeadedBucket<Id> {
  return { heading, rank, chain, devices: [], members: [] }
}

/** Put the device under its own area's group, and in the members of every ancestor's. */
function placeInAreas<Id extends PickerId>(
  device: PickerItem<Id>,
  tree: PickerAreaTree,
  buckets: Map<string, HeadedBucket<Id>>,
): void {
  const chain =
    device.areaId === undefined || device.areaId === null ? [] : tree.path(device.areaId)
  if (chain.length === 0) {
    const none = buckets.get('-area') ?? newBucket<Id>({ kind: 'no-area' }, NO_AREA_RANK, [])
    buckets.set('-area', none)
    none.devices.push(device)
    none.members.push(device)
    return
  }
  chain.forEach((area, depth) => {
    const key = `a:${area.id}`
    const names = chain.slice(0, depth + 1).map((link) => link.name)
    const ancestors = names.slice(0, -1)
    const bucket =
      buckets.get(key) ??
      newBucket<Id>(
        {
          kind: 'area',
          label: area.name,
          path: ancestors.length === 0 ? null : ancestors.join(' › '),
        },
        0,
        names,
      )
    buckets.set(key, bucket)
    bucket.members.push(device)
    if (depth === chain.length - 1) bucket.devices.push(device)
  })
}

function placeInLocations<Id extends PickerId>(
  device: PickerItem<Id>,
  buckets: Map<string, HeadedBucket<Id>>,
): void {
  const location = blankToNull(device.location)
  const key = location === null ? '-location' : `l:${pickerLocationKey(location)}`
  const bucket =
    buckets.get(key) ??
    (location === null
      ? newBucket<Id>({ kind: 'no-location' }, NO_LOCATION_RANK, [])
      : newBucket<Id>({ kind: 'location', label: location.trim() }, 0, [location.trim()]))
  buckets.set(key, bucket)
  bucket.devices.push(device)
  bucket.members.push(device)
}

/**
 * Group the list by area, location or nothing.
 *
 * Area: a group per area that holds a listed device or has a descendant that
 * does (a device sits under its own area only; the ancestor's All / Clear take
 * the subtree), in tree order, then "No area". Location: a group per location
 * (folded; named after the first device's trimmed spelling), then "No
 * location". None: one flat list by name, then id.
 *
 * An area read that is pending or failed can NOT say a device is in no area
 * (D315), so Area mode then groups by location and returns the reason as
 * {@link PickerGrouping.fallback} for the UI's one-line note.
 */
export function groupPickerDevicesBy<Id extends PickerId>(
  devices: readonly PickerItem<Id>[],
  selected: readonly Id[],
  groupBy: PickerGroupBy,
  areas: PickerAreasRead,
): PickerGrouping<Id> {
  const picked = new Set<Id>(selected)
  const sorted = [...devices].sort(byName)
  const count = (list: readonly PickerItem<Id>[]): number =>
    list.filter((device) => picked.has(device.id)).length
  if (groupBy === 'none') {
    const group: PickerGroup<Id> = {
      key: 'all',
      type: null,
      location: null,
      devices: sorted,
      selectedCount: count(sorted),
    }
    return { groupBy, fallback: null, flat: true, groups: [group] }
  }
  const fallback: PickerAreasFallback | null =
    groupBy === 'area' && areas.state !== 'answered' ? areas.state : null
  const effective: PickerGroupBy = fallback === null ? groupBy : 'location'
  const buckets = new Map<string, HeadedBucket<Id>>()
  for (const device of sorted) {
    if (effective === 'area' && areas.state === 'answered') placeInAreas(device, areas, buckets)
    else placeInLocations(device, buckets)
  }
  const ordered = [...buckets].sort(
    ([, a], [, b]) => a.rank - b.rank || compareChains(a.chain, b.chain),
  )
  const groups = ordered.map(
    ([key, bucket]): PickerGroup<Id> => ({
      key,
      type: null,
      location: bucket.heading.kind === 'location' ? bucket.heading.label : null,
      devices: bucket.devices,
      selectedCount: count(bucket.members),
      heading: bucket.heading,
      ...(bucket.heading.kind === 'area' ? { members: bucket.members } : {}),
    }),
  )
  return { groupBy: effective, fallback, flat: false, groups }
}

/** The grouping as rows: a flat grouping draws no header and is always open. */
export function flattenPickerGrouping<Id extends PickerId>(
  grouping: PickerGrouping<Id>,
  selected: readonly Id[],
  toggles: ReadonlyMap<string, boolean>,
  searching: boolean,
): readonly PickerRow<Id>[] {
  if (!grouping.flat) return flattenPickerRows(grouping.groups, selected, toggles, searching)
  const picked = new Set<Id>(selected)
  const rows: PickerRow<Id>[] = []
  for (const group of grouping.groups) {
    for (const device of group.devices) {
      rows.push({
        kind: 'device',
        key: `d:${String(device.id)}`,
        device,
        groupKey: group.key,
        selected: picked.has(device.id),
      })
    }
  }
  return rows
}

/**
 * What a row's second line adds under "Group by": the device TYPE (it left the
 * group key), and the room wherever the header does not already say it.
 */
export interface PickerRowFacts {
  readonly location: string | null
  readonly type: string | null
}

export function pickerRowFacts<Id extends PickerId>(
  device: PickerItem<Id>,
  groupBy: PickerGroupBy,
): PickerRowFacts {
  return {
    location: groupBy === 'location' || groupBy === 'area' ? null : blankToNull(device.location),
    type: blankToNull(device.type),
  }
}

// ── Filters: Type / Area / Location + Reset (D697) ───────────────────────────
//
// Filters NARROW the list; "Group by" only arranges it, is remembered, and is not a filter —
// Reset leaves it alone. An Area filter needs the areas read: while that read has not
// ANSWERED it is suspended (not applied) and the UI says so — an unanswered read cannot say
// a device is in no area (D315). A chosen area keeps the devices of its sub-areas too
// (`PickerAreaTree.includes`, the one inclusion walk).
//
// The Area and Location facets are provisional (operator answer Q1): removing the
// Area/Location facets touches only this section.

/** The filter key of an item with no type / no location / no area. */
export const PICKER_NONE_KEY = '(none)'

export type PickerFacet = 'type' | 'area' | 'location'

/** One choosable value of a facet, with how many listed items carry it. */
export interface PickerFacetOption {
  readonly key: string
  /** The type, the location (first trimmed spelling seen), the area name; null for "(none)". */
  readonly label: string | null
  readonly count: number
}

/** What a picker (or the alarm table) narrows by, applied in this order. */
export interface PickerFilters {
  readonly query: string
  readonly types: readonly string[]
  /** Area ids; each keeps its sub-areas' devices. */
  readonly areas: readonly string[]
  readonly locations: readonly string[]
}

export const PICKER_NO_FILTERS: PickerFilters = { query: '', types: [], areas: [], locations: [] }

/** A facet value as an item carries it: its key, and the label to show (null: none). */
interface FacetValue {
  readonly key: string
  readonly label: string | null
}

const NO_FACET_VALUE: FacetValue = { key: PICKER_NONE_KEY, label: null }

function facetValue<Id extends PickerId>(
  item: PickerItem<Id>,
  facet: PickerFacet,
  areas: PickerAreasRead,
): FacetValue {
  if (facet === 'type') {
    const type = blankToNull(item.type)
    return type === null ? NO_FACET_VALUE : { key: type, label: type }
  }
  if (facet === 'location') {
    const location = blankToNull(item.location)
    return location === null
      ? NO_FACET_VALUE
      : { key: pickerLocationKey(location), label: location.trim() }
  }
  if (areas.state !== 'answered' || item.areaId === undefined || item.areaId === null) {
    return NO_FACET_VALUE
  }
  const own = areas.path(item.areaId).at(-1)
  return own === undefined ? NO_FACET_VALUE : { key: own.id, label: own.name }
}

/** The key an item filters by under one facet; `(none)` when it has no such value. */
export function pickerFacetKey<Id extends PickerId>(
  item: PickerItem<Id>,
  facet: PickerFacet,
  areas: PickerAreasRead,
): string {
  return facetValue(item, facet, areas).key
}

function compareFacetOptions(a: PickerFacetOption, b: PickerFacetOption): number {
  if (a.key === PICKER_NONE_KEY || b.key === PICKER_NONE_KEY) {
    return a.key === b.key ? 0 : a.key === PICKER_NONE_KEY ? 1 : -1
  }
  return (a.label ?? '').localeCompare(b.label ?? '')
}

/** Every value of a facet the list holds (plus chosen ones it no longer holds, at 0). */
export function pickerFacetOptions<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
  facet: PickerFacet,
  chosen: readonly string[],
  areas: PickerAreasRead,
): readonly PickerFacetOption[] {
  if (facet === 'area' && areas.state !== 'answered') return []
  const byKey = new Map<string, { label: string | null; count: number }>()
  const bump = (key: string, label: string | null): void => {
    const have = byKey.get(key)
    if (have === undefined) byKey.set(key, { label, count: 1 })
    else have.count++
  }
  for (const item of items) {
    // An area counts every device UNDER it, like the filter does (`keepAreas`):
    // the device is a member of its own area and of each ancestor.
    if (facet === 'area' && areas.state === 'answered' && item.areaId != null) {
      const chain = areas.path(item.areaId)
      if (chain.length > 0) {
        for (const area of chain) bump(area.id, area.name)
        continue
      }
    }
    const value = facetValue(item, facet, areas)
    bump(value.key, value.label)
  }
  for (const key of chosen) {
    if (!byKey.has(key)) byKey.set(key, { label: key === PICKER_NONE_KEY ? null : key, count: 0 })
  }
  const options: PickerFacetOption[] = []
  for (const [key, entry] of byKey) options.push({ key, label: entry.label, count: entry.count })
  return options.sort(compareFacetOptions)
}

/** An area filter is chosen but the areas read has not answered: it is paused, not applied. */
export function pickerAreaFilterSuspended(filters: PickerFilters, areas: PickerAreasRead): boolean {
  return filters.areas.length > 0 && areas.state !== 'answered'
}

function keepFacet<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
  facet: PickerFacet,
  chosen: readonly string[],
  areas: PickerAreasRead,
): readonly PickerItem<Id>[] {
  if (chosen.length === 0) return items
  return items.filter((item) => chosen.includes(pickerFacetKey(item, facet, areas)))
}

/** The chosen areas and everything under them; `(none)` keeps the unplaced devices. */
function keepAreas<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
  chosen: readonly string[],
  areas: PickerAreaTree,
): readonly PickerItem<Id>[] {
  if (chosen.length === 0) return items
  const covered = new Set<string>()
  for (const id of chosen) for (const included of areas.includes(id)) covered.add(included)
  const none = chosen.includes(PICKER_NONE_KEY)
  return items.filter((item) => {
    const own = pickerFacetKey(item, 'area', { state: 'answered', ...areas })
    return own === PICKER_NONE_KEY ? none : covered.has(own)
  })
}

/** Search, then Type, Area (only from an answered read), Location. No filter: the list itself. */
export function applyPickerFilters<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
  filters: PickerFilters,
  areas: PickerAreasRead,
): readonly PickerItem<Id>[] {
  const searched = filterPickerDevices(items, filters.query)
  const typed = keepFacet(searched, 'type', filters.types, areas)
  const placed = areas.state === 'answered' ? keepAreas(typed, filters.areas, areas) : typed
  return keepFacet(placed, 'location', filters.locations, areas)
}

/** Tick or untick one filter key. */
export function togglePickerKey(chosen: readonly string[], key: string): string[] {
  return chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]
}

export function pickerFiltersActive(filters: PickerFilters): boolean {
  return (
    filters.query.trim() !== '' ||
    filters.types.length > 0 ||
    filters.areas.length > 0 ||
    filters.locations.length > 0
  )
}

/** Reset clears search, Type, Area and Location — never "Group by". */
export function resetPickerFilters(): PickerFilters {
  return PICKER_NO_FILTERS
}

/**
 * Selected ids the current filters hide — they stay selected, they are only not listed. Only a
 * LISTED device can be hidden: an id the list does not hold at all (removed, unknown, off-offer)
 * is not "hidden", so it is not counted.
 */
export function pickerHiddenSelectedCount<Id extends PickerId>(
  selected: readonly Id[],
  list: readonly PickerItem<Id>[],
  matches: readonly PickerItem<Id>[],
): number {
  const listed = new Set<Id>(list.map((item) => item.id))
  const shown = new Set<Id>(matches.map((item) => item.id))
  return selected.filter((id) => listed.has(id) && !shown.has(id)).length
}

/** A dropdown is drawn when it can narrow (two values or more) or a key is chosen. */
export function pickerFacetFilterShown(
  options: readonly PickerFacetOption[],
  chosen: readonly string[],
): boolean {
  return options.length >= 2 || chosen.length > 0
}
