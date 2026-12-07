import type { DeviceSearchRequires } from '@dominevo/types'
import { ListFilter, Search } from 'lucide-react'
import { type JSX, type ReactNode, type UIEvent, useMemo, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { capabilityListLabel } from '../../lib/capability-label'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { Badge } from '../../primitives/badge'
import { Skeleton } from '../../primitives/skeleton'
import { INPUT_SHELL } from '../device-picker/SelectedChip'
import { DeviceValueRail, DeviceValueRailFrame } from './device-value-rail'
import { DeviceRows, ListState, ValuesPage } from './device-value-rows'
import {
  buildSections,
  derivePickerState,
  excludeItems,
  FACET_KEYS,
  hasFacets,
  NO_FACETS,
  type FacetSelection,
  type PickedValue,
  type PickKind,
  toggleFacet,
  toSearchFilters,
} from './device-value-picker-model'
import {
  SEARCH_DEBOUNCE_MS,
  useDebouncedValue,
  useDeviceValueSearch,
  useResolvedDevices,
} from './use-device-value-search'

/** How close to the bottom (px) the list asks for the next page. */
const NEXT_PAGE_THRESHOLD_PX = 96

export interface DeviceValuePanelProps {
  readonly requires?: DeviceSearchRequires
  readonly contextDeviceId?: number
  /** Device types the field is fixed to (a `device-select` filter), narrowed by the Type facet. */
  readonly fixedTypes?: readonly string[]
  readonly excludeIds?: readonly number[]
  readonly excludeTypes?: readonly string[]
  readonly kind: PickKind
  readonly multiple: boolean
  readonly picked: readonly PickedValue[]
  readonly onSelect: (value: PickedValue) => void
  /** Start with the filter rail (the popover variant). */
  readonly railFirst: boolean
  /** Ids this field offered last time, most recent first. */
  readonly recentIds: readonly number[]
  /** Focus the search on mount (default true: the panel opened from a click). */
  readonly autoFocus?: boolean
  /** Stretch to a flex parent and scroll the rows inside it (a full-height dialog). */
  readonly fill?: boolean
  /**
   * Take the final height (the cap) from the first paint instead of growing as
   * the list and the filter rail arrive, so a popover anchored to the field
   * computes its position once and never moves when the answer lands.
   */
  readonly stableHeight?: boolean
  /**
   * Lay the filter rail and the device list out yourself (a resizable split). The rail is
   * null while the facets are not known. The panel keeps its own box and height cap.
   */
  /**
   * Where the filter facets (Location, Integration, Type) sit. `side` (default): a rail beside
   * the list, a third column in a split dialog. `above`: a compact "Filters" toggle in the
   * search row that opens the facets over the list, so the list keeps the whole width.
   */
  readonly filterPlacement?: 'side' | 'above'
  /**
   * What the requirement is called in the count line ("15 devices support “Open”"), already
   * in the reader's language. Defaults to the humanised capability / action ids.
   */
  readonly requiresLabel?: string
  readonly columns?: (parts: { readonly rail: ReactNode; readonly list: ReactNode }) => ReactNode
}

/**
 * The picker's dropdown body: search, the "N devices support {Capability}"
 * line, the optional filter rail, and the list. The inline variant starts
 * without the rail and escalates to it with "Browse all…" keeping the query.
 */
export function DeviceValuePanel(props: DeviceValuePanelProps): JSX.Element {
  const t = useUiText()
  const [text, setText] = useState('')
  const [facets, setFacets] = useState<FacetSelection>(NO_FACETS)
  const above = props.filterPlacement === 'above'
  const [railOpen, setRailOpen] = useState(props.railFirst)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [showIncompatible, setShowIncompatible] = useState(false)
  const [drilled, setDrilled] = useState<number | null>(null)
  const debounced = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS)

  const caps = props.requires?.caps ?? []
  const actions = props.requires?.actions ?? []
  const hasCap = caps.length > 0
  const hasRequire = hasCap || actions.length > 0
  const joiner =
    props.requires?.mode === 'all'
      ? t('uiLibrary.deviceValuePicker.and', 'and')
      : t('uiLibrary.deviceValuePicker.or', 'or')
  const capLabel = props.requiresLabel ?? capabilityListLabel(hasCap ? caps : actions, t, joiner)
  const search = useDeviceValueSearch(
    {
      text: debounced === '' ? undefined : debounced,
      requires: props.requires,
      filters: toSearchFilters(facets, props.fixedTypes),
      includeIncompatible: showIncompatible || undefined,
      contextDeviceId: props.contextDeviceId,
    },
    true,
  )
  const recent = useResolvedDevices(props.recentIds, props.requires)
  // The choice the panel OPENED on: resolved by id, so it is listed (and marked) even when it sits
  // beyond the first page of a 1,600-device fleet. A snapshot, so a row does not jump to the top
  // while the operator ticks several.
  const [pickedIds] = useState(() => [...new Set(props.picked.map((value) => value.deviceId))])
  const pickedResolved = useResolvedDevices(pickedIds, props.requires)
  const narrowed = debounced !== '' || hasFacets(facets)
  const exclude = { ids: props.excludeIds, types: props.excludeTypes }
  const items = useMemo(
    () => excludeItems(search.items, exclude),
    [search.items, props.excludeIds, props.excludeTypes],
  )
  const suggested = excludeItems(search.first?.suggested ?? [], exclude)
  const recentItems = excludeItems(
    (recent.result?.items ?? []).filter((i) => i.compatible),
    exclude,
  )
  const state = derivePickerState({
    isPending: search.isPending,
    isError: search.isError,
    result: search.first,
    itemCount: items.length,
    narrowed,
  })
  const selectedItems = excludeItems(
    (pickedResolved.result?.items ?? []).filter((i) => pickedIds.includes(i.id)),
    exclude,
  )
  const sections = useMemo(
    () =>
      buildSections({
        items,
        suggested,
        recent: recentItems,
        selected: selectedItems,
        shortlist: !narrowed,
      }),
    [items, suggested, recentItems, selectedItems, narrowed],
  )
  const drilledItem = drilled === null ? undefined : items.find((i) => i.id === drilled)
  const inPlace = railOpen
  const first = search.first
  const activeFacets = FACET_KEYS.reduce((n, key) => n + facets[key].length, 0)

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (el.scrollHeight - el.scrollTop - el.clientHeight < NEXT_PAGE_THRESHOLD_PX) {
      search.fetchNextPage()
    }
  }

  // Desktop: the filter rail is always there. Phone: it opens with "Browse all…".
  const rail =
    first === undefined || above ? null : (
      <DeviceValueRailFrame open={railOpen}>
        <DeviceValueRail
          facets={first.facets}
          selection={facets}
          onToggle={(key, value) => setFacets((f) => toggleFacet(f, key, value))}
          fluid={props.columns !== undefined}
        />
      </DeviceValueRailFrame>
    )
  const list = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-border p-2">
        <div className="flex items-center gap-1.5">
          <div className={cn(INPUT_SHELL, 'min-w-0 flex-1')}>
            <Search className="h-3.5 w-3.5 shrink-0 text-foreground-subtle" aria-hidden="true" />
            <input
              type="search"
              autoFocus={props.autoFocus !== false}
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setDrilled(null)
              }}
              placeholder={t('uiLibrary.deviceValuePicker.search', 'Search name, room, type or id')}
              aria-label={t('uiLibrary.deviceValuePicker.searchLabel', 'Search devices')}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-foreground-subtle"
              onKeyDown={(e) => {
                if (e.key !== 'ArrowDown') return
                e.currentTarget
                  .closest('[data-dvp-panel]')
                  ?.querySelector<HTMLElement>('[data-dvp-row]')
                  ?.focus()
              }}
            />
          </div>
          {above && first !== undefined && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              aria-expanded={filtersOpen}
              data-testid="dvp-filters-toggle"
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <ListFilter className="h-3.5 w-3.5" aria-hidden="true" />
              {t('uiLibrary.deviceValuePicker.filters', 'Filters')}
              {activeFacets > 0 && (
                <Badge variant="info" size="sm">
                  {activeFacets}
                </Badge>
              )}
            </Button>
          )}
        </div>
        {above && first !== undefined && filtersOpen && (
          <div className="max-h-[40dvh] overflow-y-auto rounded-md border border-border">
            <DeviceValueRail
              facets={first.facets}
              selection={facets}
              onToggle={(key, value) => setFacets((f) => toggleFacet(f, key, value))}
              fluid
            />
          </div>
        )}
        {first === undefined ? (
          <Skeleton className="h-4 w-40" />
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-foreground-muted">
            <span>
              {hasRequire
                ? t(
                    'uiLibrary.deviceValuePicker.supportCount',
                    {
                      one: '{{count}} device supports “{{cap}}”',
                      other: '{{count}} devices support “{{cap}}”',
                    },
                    { cap: capLabel, count: first.compatibleTotal },
                  )
                : t(
                    'uiLibrary.deviceValuePicker.devicesCount',
                    { one: '{{count}} device', other: '{{count}} devices' },
                    { count: first.total },
                  )}
            </span>
            {first.hiddenIncompatible > 0 && (
              <Button
                variant="unstyled"
                type="button"
                className="text-primary hover:underline"
                onClick={() => setShowIncompatible((v) => !v)}
              >
                {showIncompatible
                  ? t(
                      'uiLibrary.deviceValuePicker.hideIncompatible',
                      'hide the ones that don’t support it',
                    )
                  : t(
                      'uiLibrary.deviceValuePicker.showIncompatible',
                      'show the {{count}} that don’t support it',
                      {
                        count: first.hiddenIncompatible,
                      },
                    )}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" onScroll={onScroll} data-testid="dvp-scroll">
        {state.kind !== 'ready' ? (
          <ListState
            state={state}
            capLabel={capLabel}
            hasCap={hasRequire}
            query={debounced}
            onRetry={search.refetch}
          />
        ) : drilledItem !== undefined && !inPlace ? (
          <ValuesPage
            item={drilledItem}
            multiple={props.multiple}
            picked={props.picked}
            onSelect={props.onSelect}
            onBack={() => setDrilled(null)}
          />
        ) : (
          <>
            <DeviceRows
              sections={sections}
              kind={props.kind}
              multiple={props.multiple}
              picked={props.picked}
              onSelect={props.onSelect}
              inPlace={inPlace}
              expandedId={drilled}
              onDrill={setDrilled}
              capLabel={capLabel}
            />
            {search.isFetchingNextPage && <Skeleton className="m-3 h-8" />}
          </>
        )}
      </div>
      {!railOpen && !above && (
        <div className="border-t border-border p-1.5 sm:hidden">
          <Button variant="ghost" size="sm" onClick={() => setRailOpen(true)}>
            {t('uiLibrary.deviceValuePicker.browseAll', 'Browse all…')}
          </Button>
        </div>
      )}
    </div>
  )

  return (
    <div
      data-dvp-panel=""
      className={
        props.fill === true
          ? cn('flex min-h-0 flex-1 flex-col', !above && 'sm:flex-row')
          : props.stableHeight === true
            ? 'flex h-[min(70vh,34rem)] min-h-0 flex-col sm:flex-row'
            : 'flex max-h-[min(70vh,34rem)] min-h-0 flex-col sm:flex-row'
      }
    >
      {props.columns === undefined ? (
        <>
          {rail}
          {list}
        </>
      ) : (
        props.columns({ rail, list })
      )}
    </div>
  )
}
