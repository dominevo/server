/**
 * The filter bar above a picker's list (D697): search, "Group by" (when the
 * list offers it), the Type / Area / Location dropdowns and "Reset filters".
 *
 * It owns no filter state — the caller holds `PickerFilters` and applies them
 * (`applyPickerFilters`); this only draws the controls and reports changes.
 * The search box keeps its own text so typing is instant, and tells the
 * caller `PICKER_SEARCH_DEBOUNCE_MS` after the last keystroke.
 *
 * The Area and Location dropdowns are provisional (operator answer Q1): to
 * drop them, delete the two `FacetDropdown` uses in {@link DeviceFilterBar}
 * and their option props — the model side is described in
 * `device-picker-model.ts`.
 *
 *  - D315: an areas read that has not answered draws the Area dropdown
 *    DISABLED ("loading areas…" / "areas unavailable"), never empty, and a
 *    chosen area is reported as paused, not as matching nothing.
 *  - "Reset filters" clears search, Type, Area and Location and leaves the
 *    Group-by choice alone.
 */

import { Button, Checkbox } from '../../primitives/index.js'
import { useSearchFieldHotkey } from '../../hotkeys/use-search-field-hotkey'
import { Popover, PopoverContent, PopoverTrigger } from '../../primitives/popover.js'
import { Search } from 'lucide-react'
import { useEffect, useRef, useState, type JSX } from 'react'
import { defaultUiText, useUiText, type UiTextFn } from '../../contexts/ui-text'
import { deviceTypeLabel } from '../device-meta'
import { INPUT_SHELL } from './SelectedChip.js'
import {
  PICKER_GROUP_BY_MODES,
  PICKER_NONE_KEY,
  PICKER_SEARCH_DEBOUNCE_MS,
  type PickerFacet,
  type PickerFacetOption,
  type PickerFilters,
  type PickerGroupBy,
  type PickerAreasFallback,
  type PickerAreasRead,
  pickerFacetFilterShown,
  pickerFiltersActive,
  pickerAreaFilterSuspended,
  resetPickerFilters,
  togglePickerKey,
} from './device-picker-model'

/** The Group-by control's inputs, as the admin device lists pass them. */
export interface DeviceFilterBarGrouping {
  readonly groupBy: PickerGroupBy
  readonly onGroupByChange: (next: PickerGroupBy) => void
  /** Set when Area mode is showing locations because the areas had not answered. */
  readonly fallback: PickerAreasFallback | null
}

export interface DeviceFilterBarProps {
  readonly filters: PickerFilters
  readonly onFiltersChange: (next: PickerFilters) => void
  readonly typeOptions: readonly PickerFacetOption[]
  readonly areaOptions: readonly PickerFacetOption[]
  readonly locationOptions: readonly PickerFacetOption[]
  /** The areas read — decides whether the Area dropdown is enabled and what it says. */
  readonly areas: PickerAreasRead
  /** Group by, when the list offers it (the device picker and the alarm table do). */
  readonly grouping?: DeviceFilterBarGrouping
  readonly searchPlaceholder: string
  readonly searchLabel: string
  readonly disabled?: boolean
}

/** "media-player" → "Media player"; null → "No type". */
export function typeLabel(type: string | null, t: UiTextFn = defaultUiText): string {
  if (type === null) return t('uiLibrary.deviceFilterBar.noType', 'No type')
  return deviceTypeLabel(type, t)
}

function groupByLabel(mode: PickerGroupBy, t: UiTextFn): string {
  switch (mode) {
    case 'area':
      return t('uiLibrary.deviceFilterBar.area', 'Area')
    case 'location':
      return t('uiLibrary.deviceFilterBar.location', 'Location')
    case 'none':
      return t('uiLibrary.deviceFilterBar.none', 'None')
  }
}

function facetTitle(facet: PickerFacet, t: UiTextFn): string {
  switch (facet) {
    case 'type':
      return t('uiLibrary.deviceFilterBar.type', 'Type')
    case 'area':
      return t('uiLibrary.deviceFilterBar.area', 'Area')
    case 'location':
      return t('uiLibrary.deviceFilterBar.location', 'Location')
  }
}

function noValueLabel(facet: PickerFacet, t: UiTextFn): string {
  switch (facet) {
    case 'type':
      return t('uiLibrary.deviceFilterBar.noType', 'No type')
    case 'area':
      return t('uiLibrary.deviceFilterBar.noArea', 'No area')
    case 'location':
      return t('uiLibrary.deviceFilterBar.noLocation', 'No location')
  }
}

function optionLabel(facet: PickerFacet, option: PickerFacetOption, t: UiTextFn): string {
  if (option.key === PICKER_NONE_KEY || option.label === null) return noValueLabel(facet, t)
  return facet === 'type' ? typeLabel(option.label, t) : option.label
}

interface GroupByControlProps {
  readonly grouping: DeviceFilterBarGrouping
}

/** "Group by: Area | Location | None", and why Area is showing locations. */
function GroupByControl({ grouping }: GroupByControlProps) {
  const t = useUiText()
  return (
    <div className="mb-1.5">
      <div
        role="radiogroup"
        aria-label={t('uiLibrary.deviceFilterBar.groupBy', 'Group by')}
        className="flex flex-wrap items-center gap-1 text-caption text-foreground-subtle"
      >
        <span className="mr-1 font-semibold uppercase tracking-wide">
          {t('uiLibrary.deviceFilterBar.groupBy', 'Group by')}
        </span>
        {PICKER_GROUP_BY_MODES.map((mode) => {
          const active = mode === grouping.groupBy
          return (
            <button // ui-check-ok: radio chip of a group-by switch, not an action button
              key={mode}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => grouping.onGroupByChange(mode)}
              className={
                active
                  ? 'rounded-md border border-primary bg-primary/10 px-1.5 py-0.5 text-caption text-primary'
                  : 'rounded-md border border-border px-1.5 py-0.5 text-caption text-foreground-subtle hover:bg-surface-hover'
              }
            >
              {groupByLabel(mode, t)}
            </button>
          )
        })}
      </div>
      {grouping.fallback !== null && (
        <p className="mt-0.5 text-caption text-foreground-subtle" data-testid="picker-areas-note">
          {grouping.fallback === 'pending'
            ? t(
                'uiLibrary.deviceFilterBar.areasLoadingNote',
                'Loading areas — grouped by location for now',
              )
            : t(
                'uiLibrary.deviceFilterBar.areasUnavailableNote',
                'Areas unavailable — grouped by location',
              )}
        </p>
      )}
    </div>
  )
}

interface FacetDropdownProps {
  readonly facet: PickerFacet
  readonly options: readonly PickerFacetOption[]
  readonly chosen: readonly string[]
  readonly onChange: (next: string[]) => void
  /** Why the dropdown cannot be used (the areas read), shown as its trigger text. */
  readonly unavailable?: string
  readonly disabled: boolean
}

function FacetDropdown({
  facet,
  options,
  chosen,
  onChange,
  unavailable,
  disabled,
}: FacetDropdownProps) {
  const t = useUiText()
  const title = facetTitle(facet, t)
  const summary =
    unavailable !== undefined
      ? unavailable
      : chosen.length === 0
        ? t('uiLibrary.deviceFilterBar.all', 'All')
        : t('uiLibrary.deviceFilterBar.nSelected', '{{count}} selected', { count: chosen.length })
  return (
    <div data-testid={`picker-filter-${facet}`}>
      <Popover>
        <PopoverTrigger
          disabled={disabled || unavailable !== undefined}
          className="rounded-md border border-border px-1.5 py-0.5 text-caption text-foreground hover:bg-surface-hover disabled:opacity-50"
        >
          {title}: {summary}
        </PopoverTrigger>
        <PopoverContent className="min-w-[200px] max-h-[40vh] overflow-y-auto p-1">
          {options.map((option) => {
            const label = optionLabel(facet, option, t)
            return (
              <label
                key={option.key}
                className="flex cursor-pointer items-center gap-2 px-2 py-1 text-xs text-foreground hover:bg-surface-hover"
              >
                <Checkbox
                  checked={chosen.includes(option.key)}
                  onChange={() => onChange(togglePickerKey(chosen, option.key))}
                  aria-label={label}
                />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <span className="text-caption text-foreground-subtle">({option.count})</span>
              </label>
            )
          })}
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** Why the Area dropdown cannot be used, or undefined when the read answered. */
function areaUnavailable(areas: PickerAreasRead, t: UiTextFn): string | undefined {
  if (areas.state === 'pending')
    return t('uiLibrary.deviceFilterBar.loadingAreas', 'loading areas…')
  if (areas.state === 'failed')
    return t('uiLibrary.deviceFilterBar.areasUnavailable', 'areas unavailable')
  return undefined
}

export function DeviceFilterBar({
  filters,
  onFiltersChange,
  typeOptions,
  areaOptions,
  locationOptions,
  areas,
  grouping,
  searchPlaceholder,
  searchLabel,
  disabled = false,
}: DeviceFilterBarProps): JSX.Element {
  const searchFieldRef = useRef<HTMLInputElement>(null)
  useSearchFieldHotkey(searchFieldRef)
  const t = useUiText()
  const [text, setText] = useState(filters.query)
  // The latest filters, for the debounce timer: it fires after other facets may have changed.
  const latest = useRef({ filters, onFiltersChange })
  latest.current = { filters, onFiltersChange }

  useEffect(() => {
    if (text === latest.current.filters.query) return
    const timer = setTimeout(
      () => latest.current.onFiltersChange({ ...latest.current.filters, query: text }),
      PICKER_SEARCH_DEBOUNCE_MS,
    )
    return () => clearTimeout(timer)
  }, [text])

  const unavailable = areaUnavailable(areas, t)
  const areaShown = unavailable !== undefined || pickerFacetFilterShown(areaOptions, filters.areas)
  const active = pickerFiltersActive(filters) || text.trim() !== ''

  return (
    <div className="space-y-1.5" data-testid="device-filter-bar">
      {grouping !== undefined && <GroupByControl grouping={grouping} />}
      <div className={INPUT_SHELL}>
        <Search className="h-3.5 w-3.5 shrink-0 text-foreground-subtle" />
        <input
          ref={searchFieldRef}
          type="text"
          value={text}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-foreground-disabled"
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {pickerFacetFilterShown(typeOptions, filters.types) && (
          <FacetDropdown
            facet="type"
            options={typeOptions}
            chosen={filters.types}
            onChange={(types) => onFiltersChange({ ...filters, types })}
            disabled={disabled}
          />
        )}
        {areaShown && (
          <FacetDropdown
            facet="area"
            options={areaOptions}
            chosen={filters.areas}
            onChange={(next) => onFiltersChange({ ...filters, areas: next })}
            {...(unavailable !== undefined ? { unavailable } : {})}
            disabled={disabled}
          />
        )}
        {pickerFacetFilterShown(locationOptions, filters.locations) && (
          <FacetDropdown
            facet="location"
            options={locationOptions}
            chosen={filters.locations}
            onChange={(locations) => onFiltersChange({ ...filters, locations })}
            disabled={disabled}
          />
        )}
        {active && (
          <Button
            variant="ghost"
            data-testid="picker-reset-filters"
            onClick={() => {
              setText('')
              onFiltersChange(resetPickerFilters())
            }}
          >
            {t('uiLibrary.deviceFilterBar.resetFilters', 'Reset filters')}
          </Button>
        )}
      </div>
      {pickerAreaFilterSuspended(filters, areas) && (
        <p className="text-caption text-foreground-subtle" data-testid="picker-area-filter-paused">
          {t('uiLibrary.deviceFilterBar.areaFilterPaused', 'Area filter paused — areas not loaded')}
        </p>
      )}
    </div>
  )
}
