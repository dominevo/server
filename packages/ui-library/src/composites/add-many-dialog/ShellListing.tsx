/**
 * The search, the one Filters button and the grouped rows that sit inside a
 * {@link SelectionShell}: shared by the add-many dialog and the scope selector,
 * so both draw the same list with the same Group by / Type / Area controls.
 *
 * The caller hands over COMPATIBLE items only (D1138). Nothing here can ask for
 * an item that cannot be used.
 */
import { Check, Filter, Search } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { TEXT_SECTION_LABEL } from '../../lib/responsive'
import { Button } from '../../primitives/button'
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from '../../primitives/dropdown'
import { Input } from '../../primitives/input'
import { SelectionShellGroup, SelectionShellRow } from '../selection-shell/SelectionShell'
import {
  type AddManyGroup,
  type AddManyGroupBy,
  type AddManyId,
  type AddManyItem,
  buildListing,
  distinctValues,
  setGroupPicked,
} from './add-many-model'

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
  readonly filterControl: ReactNode | undefined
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
  const [groupBy, setGroupBy] = useState<AddManyGroupBy>('area')
  const [typeFilter, setTypeFilter] = useState<string | null>(null)
  const [areaFilter, setAreaFilter] = useState<string | null>(null)

  useEffect(() => {
    if (!active) {
      setQuery('')
      setGroupBy('area')
      setTypeFilter(null)
      setAreaFilter(null)
    }
  }, [active])

  const types = useMemo(() => distinctValues(items, (item) => item.type), [items])
  const areas = useMemo(() => distinctValues(items, (item) => item.group), [items])
  const hasLocations = useMemo(() => items.some((item) => item.location !== undefined), [items])
  // Group by is offered only where there is more than one way to group.
  const groupModes: readonly AddManyGroupBy[] = [
    ...(areas.length > 0 ? (['area'] as const) : []),
    ...(hasLocations ? (['location'] as const) : []),
    'none',
  ]
  const effectiveGroupBy = groupModes.includes(groupBy) ? groupBy : (groupModes[0] ?? 'none')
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
        typeFilter,
        areaFilter,
      }),
    [items, query, suggestions, locked, t, effectiveGroupBy, typeFilter, areaFilter],
  )

  const activeFilter = filters.find((f) => f.id === filterId) ?? filters[0]
  const groupModeLabel = (mode: AddManyGroupBy): string =>
    mode === 'area'
      ? (areaLabel ?? t('uiLibrary.addMany.groupArea', 'Area'))
      : mode === 'location'
        ? t('uiLibrary.addMany.groupLocation', 'Location')
        : t('uiLibrary.addMany.groupNone', 'None')
  const anyLabel = t('uiLibrary.addMany.any', 'All')
  const showGroupBy = groupModes.length > 1
  const showType = types.length > 1
  const showArea = areas.length > 1
  const showFilters = filters.length > 1
  const filterCount = (typeFilter === null ? 0 : 1) + (areaFilter === null ? 0 : 1)
  const sectionLabel = (text: string): ReactNode => (
    <div role="presentation" className={cn(TEXT_SECTION_LABEL, 'px-2 pb-0.5 pt-2')}>
      {text}
    </div>
  )
  const filterControl =
    showGroupBy || showType || showArea || showFilters ? (
      <Dropdown>
        <DropdownTrigger
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs text-foreground"
          aria-label={t('uiLibrary.addMany.filters', 'Filters')}
        >
          <Filter className="h-3.5 w-3.5" aria-hidden="true" />
          {t('uiLibrary.addMany.filters', 'Filters')}
          {filterCount > 0 && ` · ${filterCount}`}
        </DropdownTrigger>
        <DropdownContent>
          {showGroupBy && (
            <>
              {sectionLabel(t('uiLibrary.addMany.groupBy', 'Group by'))}
              {groupModes.map((mode) => (
                <DropdownItem
                  key={mode}
                  icon={mode === effectiveGroupBy ? Check : undefined}
                  onClick={() => setGroupBy(mode)}
                >
                  {groupModeLabel(mode)}
                </DropdownItem>
              ))}
            </>
          )}
          {showType && (
            <>
              {sectionLabel(t('uiLibrary.addMany.type', 'Type'))}
              {[null, ...types].map((value) => (
                <DropdownItem
                  key={value ?? '\u0000any'}
                  icon={value === typeFilter ? Check : undefined}
                  onClick={() => setTypeFilter(value)}
                >
                  {value ?? anyLabel}
                </DropdownItem>
              ))}
            </>
          )}
          {showArea && (
            <>
              {sectionLabel(areaLabel ?? t('uiLibrary.addMany.area', 'Area'))}
              {[null, ...areas].map((value) => (
                <DropdownItem
                  key={value ?? '\u0000any'}
                  icon={value === areaFilter ? Check : undefined}
                  onClick={() => setAreaFilter(value)}
                >
                  {value ?? anyLabel}
                </DropdownItem>
              ))}
            </>
          )}
          {showFilters && (
            <>
              {sectionLabel(t('uiLibrary.addMany.show', 'Show'))}
              {filters.map((f) => (
                <DropdownItem
                  key={f.id}
                  icon={f.id === activeFilter?.id ? Check : undefined}
                  onClick={() => onFilterChange?.(f.id)}
                >
                  {f.label}
                </DropdownItem>
              ))}
            </>
          )}
        </DropdownContent>
      </Dropdown>
    ) : undefined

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
          searchPlaceholder ?? t('uiLibrary.addMany.search', 'Search by name, area or type')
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
              ? { detail: lockedNote ?? t('uiLibrary.addMany.alreadyIn', 'Already added') }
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
