/**
 * The row under the search of every list choice (add-many, pick-one, scope),
 * always drawn and the SAME at every width (D1158):
 *
 *   Group by [selector]   [facet] [facet] [facet]   Show [selector]        X
 *
 * Every control is a library selector: Group by and the owner's own narrowing
 * ("Show") are a single-choice `Select`, each facet (Device type, Device role,
 * Area) a multi-choice `Selector` chip that states its own count. Both open an
 * anchored list on a regular window and a bottom sheet on a compact one, so
 * there is no phone variant to keep in step. The controls WRAP, never scroll
 * sideways; the X sits outside the wrapping run and clears the search text and
 * every facet. Below `sm` (640 px) each control is a 44 px touch target and
 * Group by takes a line of its own.
 */
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { IconButton } from '../../primitives/icon-button'
import { Select } from '../../primitives/select'
import { Selector } from '../../selector/web/Selector'
import type { AddManyFacet, AddManyFacetSelection, AddManyGroupBy } from './add-many-model'

export interface FacetChoice {
  readonly facet: AddManyFacet
  readonly title: string
  readonly options: readonly {
    readonly value: string
    readonly count: number
  }[]
}

export interface ShellFilterOption {
  readonly id: string
  readonly label: string
}

export interface ShellFilterRowProps {
  readonly groupModes: readonly AddManyGroupBy[]
  readonly groupBy: AddManyGroupBy
  readonly groupModeLabel: (mode: AddManyGroupBy) => string
  readonly onGroupBy: (mode: AddManyGroupBy) => void
  readonly facets: readonly FacetChoice[]
  readonly selection: AddManyFacetSelection
  /** The ticked values of one facet; empty means every value. */
  readonly onFacetChange: (facet: AddManyFacet, values: readonly string[]) => void
  /** The owner's own narrowing: one entry active. */
  readonly shows: readonly ShellFilterOption[]
  readonly activeShowId: string | undefined
  readonly onShow: (id: string) => void
  /** True while the search has text or a facet is ticked. */
  readonly canClear: boolean
  /** Empties the search text and every facet. Group by and Show are not filters the X resets. */
  readonly onClearAll: () => void
}

/** One height for every control of the row: a touch target when compact (L1), dense from `sm`. */
const CONTROL_HEIGHT = 'h-11 sm:h-8'

function ChoiceSelect({
  label,
  testId,
  options,
  value,
  onChange,
}: {
  readonly label: string
  readonly testId: string
  readonly options: readonly ShellFilterOption[]
  readonly value: string | undefined
  readonly onChange: (id: string) => void
}): ReactNode {
  return (
    // Compact (L1): the selector takes the line. From `sm`: label and a fixed-width selector inline.
    <label className="flex w-full min-w-0 items-center gap-2 text-xs text-foreground-muted sm:w-auto">
      <span className="shrink-0">{label}</span>
      <Select
        data-testid={testId}
        aria-label={label}
        wrapperClassName="relative min-w-0 flex-1 sm:w-40 sm:flex-none"
        className={CONTROL_HEIGHT}
        value={value ?? ''}
        // One way to choose is no choice: the control keeps its place, disabled.
        disabled={options.length < 2}
        options={options.map((option) => ({ value: option.id, label: option.label }))}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

export function ShellFilterRow({
  groupModes,
  groupBy,
  groupModeLabel,
  onGroupBy,
  facets,
  selection,
  onFacetChange,
  shows,
  activeShowId,
  onShow,
  canClear,
  onClearAll,
}: ShellFilterRowProps): ReactNode {
  const t = useUiText()
  return (
    <div
      role="toolbar"
      aria-label={t('uiLibrary.addMany.filters', 'Filters')}
      data-testid="shell-filter-row"
      className="flex min-w-0 items-start gap-1 sm:gap-2"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-x-3">
        <ChoiceSelect
          label={t('uiLibrary.addMany.groupBy', 'Group by')}
          testId="shell-group-by"
          options={groupModes.map((mode) => ({ id: mode, label: groupModeLabel(mode) }))}
          value={groupBy}
          onChange={(id) => {
            const mode = groupModes.find((m) => m === id)
            if (mode) onGroupBy(mode)
          }}
        />
        {facets.map((choice) => (
          <Selector
            key={choice.facet}
            kind="multi"
            emptyMeans="all"
            trigger="chip"
            label={choice.title}
            testId={`shell-facet-${choice.facet}`}
            triggerClassName={CONTROL_HEIGHT}
            options={choice.options.map((option) => ({
              value: option.value,
              label: option.value,
              count: option.count,
            }))}
            value={selection[choice.facet]}
            onChange={(values) => onFacetChange(choice.facet, values)}
          />
        ))}
        {shows.length > 1 && (
          <ChoiceSelect
            label={t('uiLibrary.addMany.show', 'Show')}
            testId="shell-show"
            options={shows}
            value={activeShowId}
            onChange={onShow}
          />
        )}
      </div>
      <IconButton
        variant="ghost"
        icon={X}
        data-testid="shell-clear-filters"
        aria-label={t('uiLibrary.addMany.clearAll', 'Clear filters')}
        disabled={!canClear}
        className="h-11 w-11 shrink-0 sm:h-8 sm:w-8"
        onClick={onClearAll}
      />
    </div>
  )
}
