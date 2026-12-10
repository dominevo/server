/**
 * The search, the filter row and the grouped rows that sit inside a
 * {@link SelectionShell}: shared by the add-many dialog and the scope selector,
 * so both draw the same list with the same Group by / Type / Area controls.
 *
 * The caller hands over COMPATIBLE items only (D1138). Nothing here can ask for
 * an item that cannot be used.
 */
import { Search } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { Button } from '../../primitives/button'
import { Input } from '../../primitives/input'
import { SelectionShellGroup, SelectionShellRow } from '../selection-shell/SelectionShell'
import {
  type AddManyFacetSelection,
  type AddManyGroup,
  type AddManyGroupBy,
  type AddManyId,
  type AddManyItem,
  buildListing,
  facetCounts,
  NO_FACET_SELECTION,
  setGroupPicked,
} from './add-many-model'
import { type FacetChoice, ShellFilterRow } from './ShellFilterRow'

export interface AddManyFilter {
  readonly id: string
  readonly label: string
}

export interface AddManySuggestions<Id extends AddManyId> {
  readonly heading: string
  readonly ids: readonly Id[]
}

export interface ShellListingInput<Id extends AddManyId> {
  readonly items: readonly AddManyItem<Id>[]
  readonly lockedIds?: readonly Id[]
  readonly suggestions?: AddManySuggestions<Id> | null
  readonly filters?: readonly AddManyFilter[]
  readonly filterId?: string
  readonly onFilterChange?: (id: string) => void
  readonly searchPlaceholder?: string
  /** What the grouping and the group filter are called when it is not "Area" (Camera, Category). */
  readonly areaLabel?: string
  /** Resets query, grouping and filters when it turns false (a closed dialog). */
  readonly active?: boolean
}

export interface ShellListing<Id extends AddManyId> {
  readonly search: ReactNode
  readonly filterControl: ReactNode
  readonly groups: readonly AddManyGroup<Id>[]
  readonly locked: ReadonlySet<Id>
}

export function useShellListing<Id extends AddManyId>({
  items,
  lockedIds = [],
  suggestions = null,
  filters = [],
  filterId,
  onFilterChange,
  searchPlaceholder,
  areaLabel,
  active = true,
}: ShellListingInput<Id>): ShellListing<Id> {
  const t = useUiText()
  const [query, setQuery] = useState('')
  const [groupBy, setGroupBy] = useState<AddManyGroupBy | null>(null)
  const [selection, setSelection] = useState<AddManyFacetSelection>(NO_FACET_SELECTION)

  useEffect(() => {
    if (!active) {
      setQuery('')
      setGroupBy(null)
      setSelection(NO_FACET_SELECTION)
    }
  }, [active])

  const typeCounts = useMemo(() => facetCounts(items, 'type'), [items])
  const roleCounts = useMemo(() => facetCounts(items, 'role'), [items])
  const areaCounts = useMemo(() => facetCounts(items, 'area'), [items])
  const has = (pick: (item: AddManyItem<Id>) => string | undefined): boolean =>
    items.some((item) => pick(item) !== undefined && pick(item) !== '')
  // A grouping is offered only where the items carry the field, and one way to group is no choice.
  const groupModes: readonly AddManyGroupBy[] = [
    ...(has((item) => item.type) ? (['type'] as const) : []),
    ...(areaCounts.length > 0 ? (['area'] as const) : []),
    ...(has((item) => item.integration) ? (['integration'] as const) : []),
    ...(has((item) => item.location) ? (['location'] as const) : []),
    'none',
  ]
  // Device type leads; a list that names its own group (Camera, Category) keeps that one first.
  const preferred: AddManyGroupBy = areaLabel !== undefined ? 'area' : 'type'
  const effectiveGroupBy =
    groupBy !== null && groupModes.includes(groupBy)
      ? groupBy
      : groupModes.includes(preferred)
        ? preferred
        : (groupModes[0] ?? 'none')
  const locked = useMemo(() => new Set<Id>(lockedIds), [lockedIds])
  const groups = useMemo(
    () =>
      buildListing<Id>({
        items,
        query,
        suggestedIds: (suggestions?.ids ?? []).filter((id) => !locked.has(id)),
        suggestedTitle: suggestions?.heading ?? '',
        ungroupedTitle: t('uiLibrary.addMany.ungrouped', 'Other'),
        groupBy: effectiveGroupBy,
        facets: selection,
      }),
    [items, query, suggestions, locked, t, effectiveGroupBy, selection],
  )

  const groupModeLabel = (mode: AddManyGroupBy): string => {
    switch (mode) {
      case 'type':
        return t('uiLibrary.addMany.groupType', 'Device type')
      case 'area':
        return areaLabel ?? t('uiLibrary.addMany.groupArea', 'Area')
      case 'integration':
        return t('uiLibrary.addMany.groupIntegration', 'Integration')
      case 'location':
        return t('uiLibrary.addMany.groupLocation', 'Location')
      case 'none':
        return t('uiLibrary.addMany.groupNone', 'None')
    }
  }
  const allFacets: readonly FacetChoice[] = [
    {
      facet: 'type',
      title: t('uiLibrary.addMany.groupType', 'Device type'),
      options: typeCounts,
    },
    {
      facet: 'role',
      title: t('uiLibrary.addMany.filterRole', 'Device role'),
      options: roleCounts,
    },
    {
      facet: 'area',
      title: areaLabel ?? t('uiLibrary.addMany.area', 'Area'),
      options: areaCounts,
    },
  ]
  // A facet with one value narrows nothing: it is not drawn.
  const facetChoices = allFacets.filter((choice) => choice.options.length > 1)
  const activeFilter = filters.find((f) => f.id === filterId) ?? filters[0]
  const canClear =
    query !== '' || selection.type.length + selection.role.length + selection.area.length > 0
  // The row is always drawn: Group by and the X keep their place even with nothing to choose.
  const filterControl = (
    <ShellFilterRow
      groupModes={groupModes}
      groupBy={effectiveGroupBy}
      groupModeLabel={groupModeLabel}
      onGroupBy={setGroupBy}
      facets={facetChoices}
      selection={selection}
      onToggleFacetValue={(facet, value) =>
        setSelection((prev) => ({
          ...prev,
          [facet]: prev[facet].includes(value)
            ? prev[facet].filter((v) => v !== value)
            : [...prev[facet], value],
        }))
      }
      onClearFacet={(facet) => setSelection((prev) => ({ ...prev, [facet]: [] }))}
      shows={filters}
      activeShowId={activeFilter?.id}
      onShow={(id) => onFilterChange?.(id)}
      canClear={canClear}
      onClearAll={() => {
        setQuery('')
        setSelection(NO_FACET_SELECTION)
      }}
    />
  )

  const search = (
    <div className="relative">
      <Search
        className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground-muted"
        aria-hidden="true"
      />
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          searchPlaceholder ??
          t('uiLibrary.addMany.search', 'Search by name, area, integration, type or role')
        }
        aria-label={t('uiLibrary.addMany.searchLabel', 'Search')}
        className="pl-7"
      />
    </div>
  )

  return { search, filterControl, groups, locked }
}

export interface ShellGroupsProps<Id extends AddManyId> {
  readonly groups: readonly AddManyGroup<Id>[]
  readonly locked: ReadonlySet<Id>
  readonly lockedNote?: string
  readonly picked: readonly Id[]
  readonly onToggle: (id: Id) => void
  readonly onPickedChange: (next: readonly Id[]) => void
  /** One pick at a time: radio rows and no per-group All / None. */
  readonly single?: boolean
}

/** The grouped rows, each group with its own All / None. */
export function ShellGroups<Id extends AddManyId>({
  groups,
  locked,
  lockedNote,
  picked,
  onToggle,
  onPickedChange,
  single = false,
}: ShellGroupsProps<Id>): ReactNode {
  const t = useUiText()
  return groups.map((group) => (
    <SelectionShellGroup
      key={group.key}
      title={group.title}
      count={group.items.length}
      actions={
        !single && group.items.some((item) => !locked.has(item.id)) ? (
          <span className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('uiLibrary.addMany.groupAllLabel', 'Select all in {{group}}', {
                group: group.title,
              })}
              onClick={() =>
                onPickedChange(
                  setGroupPicked(
                    picked,
                    group.items.map((item) => item.id),
                    locked,
                    true,
                  ),
                )
              }
            >
              {t('uiLibrary.addMany.groupAll', 'All')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('uiLibrary.addMany.groupNoneLabel', 'Clear selection in {{group}}', {
                group: group.title,
              })}
              onClick={() =>
                onPickedChange(
                  setGroupPicked(
                    picked,
                    group.items.map((item) => item.id),
                    locked,
                    false,
                  ),
                )
              }
            >
              {t('uiLibrary.addMany.groupNone', 'None')}
            </Button>
          </span>
        ) : undefined
      }
    >
      {group.items.map((item) => {
        const isLocked = locked.has(item.id)
        return (
          <SelectionShellRow
            key={item.id}
            label={item.name}
            {...(isLocked
              ? {
                  detail: lockedNote ?? t('uiLibrary.addMany.alreadyIn', 'Already added'),
                }
              : item.detail !== undefined
                ? { detail: item.detail }
                : {})}
            checked={isLocked || picked.includes(item.id)}
            disabled={isLocked}
            single={single}
            onToggle={() => onToggle(item.id)}
          />
        )
      })}
    </SelectionShellGroup>
  ))
}
