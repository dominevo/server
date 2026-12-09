/**
 * The row under the search of every list choice (add-many, pick-one, scope):
 * Group by, one chip per facet (Device type, Device role, Area), and the owner's
 * own narrowing ("Show"). Wide: one inline row. Narrow: the SAME row scrolls
 * sideways on its own, so a phone never grows a page-wide overflow; a facet
 * chip opens its list as a popover, which the library draws as a sheet on a phone.
 */
import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { Checkbox } from '../../primitives/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '../../primitives/popover'
import type { AddManyFacet, AddManyFacetSelection, AddManyGroupBy } from './add-many-model'

export interface FacetChoice {
  readonly facet: AddManyFacet
  readonly title: string
  readonly options: readonly { readonly value: string; readonly count: number }[]
}

export interface ShellFilterRowProps {
  readonly groupModes: readonly AddManyGroupBy[]
  readonly groupBy: AddManyGroupBy
  readonly groupModeLabel: (mode: AddManyGroupBy) => string
  readonly onGroupBy: (mode: AddManyGroupBy) => void
  readonly facets: readonly FacetChoice[]
  readonly selection: AddManyFacetSelection
  readonly onToggleFacetValue: (facet: AddManyFacet, value: string) => void
  readonly onClearFacet: (facet: AddManyFacet) => void
  /** The owner's own narrowing: one segment per entry, one active. */
  readonly shows: readonly { readonly id: string; readonly label: string }[]
  readonly activeShowId: string | undefined
  readonly onShow: (id: string) => void
}

const CHIP = 'shrink-0 rounded-full'

function Segments({
  label,
  children,
}: {
  readonly label: string
  readonly children: ReactNode
}): ReactNode {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center gap-1">
      <span className="shrink-0 text-xs text-foreground-muted">{label}</span>
      {children}
    </div>
  )
}

function FacetChip({
  choice,
  ticked,
  onToggle,
  onClear,
}: {
  readonly choice: FacetChoice
  readonly ticked: readonly string[]
  readonly onToggle: (value: string) => void
  readonly onClear: () => void
}): ReactNode {
  const t = useUiText()
  const active = ticked.length > 0
  return (
    <Popover>
      <PopoverTrigger
        aria-label={choice.title}
        data-testid={`shell-facet-${choice.facet}`}
        className={cn(
          'inline-flex h-7 items-center gap-1.5 border px-2.5 text-xs',
          CHIP,
          active
            ? 'border-primary bg-primary/10 text-foreground'
            : 'border-border bg-surface text-foreground',
        )}
      >
        {choice.title}
        {active && ` · ${String(ticked.length)}`}
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="max-h-72 min-w-56 overscroll-contain p-1">
        <ul aria-label={choice.title} className="flex flex-col">
          {choice.options.map((option) => (
            <li key={option.value}>
              <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-surface-hover">
                <Checkbox
                  checked={ticked.includes(option.value)}
                  onChange={() => onToggle(option.value)}
                />
                <span className="min-w-0 flex-1 truncate text-foreground">{option.value}</span>
                <span className="text-xs text-foreground-muted">{option.count}</span>
              </label>
            </li>
          ))}
        </ul>
        {active && (
          <Button variant="ghost" size="sm" className="mt-1 w-full" onClick={onClear}>
            {t('uiLibrary.addMany.clearFacet', 'Clear')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function ShellFilterRow({
  groupModes,
  groupBy,
  groupModeLabel,
  onGroupBy,
  facets,
  selection,
  onToggleFacetValue,
  onClearFacet,
  shows,
  activeShowId,
  onShow,
}: ShellFilterRowProps): ReactNode {
  const t = useUiText()
  return (
    <div
      role="toolbar"
      aria-label={t('uiLibrary.addMany.filters', 'Filters')}
      data-testid="shell-filter-row"
      className="flex min-w-0 items-center gap-3 overflow-x-auto overscroll-x-contain pb-0.5"
    >
      {groupModes.length > 1 && (
        <Segments label={t('uiLibrary.addMany.groupBy', 'Group by')}>
          {groupModes.map((mode) => (
            <Button
              key={mode}
              size="sm"
              variant={mode === groupBy ? 'primary' : 'outline'}
              aria-pressed={mode === groupBy}
              className={CHIP}
              onClick={() => onGroupBy(mode)}
            >
              {groupModeLabel(mode)}
            </Button>
          ))}
        </Segments>
      )}
      {facets.map((choice) => (
        <FacetChip
          key={choice.facet}
          choice={choice}
          ticked={selection[choice.facet]}
          onToggle={(value) => onToggleFacetValue(choice.facet, value)}
          onClear={() => onClearFacet(choice.facet)}
        />
      ))}
      {shows.length > 1 && (
        <Segments label={t('uiLibrary.addMany.show', 'Show')}>
          {shows.map((show) => (
            <Button
              key={show.id}
              size="sm"
              variant={show.id === activeShowId ? 'primary' : 'outline'}
              aria-pressed={show.id === activeShowId}
              className={CHIP}
              onClick={() => onShow(show.id)}
            >
              {show.label}
            </Button>
          ))}
        </Segments>
      )}
    </div>
  )
}
