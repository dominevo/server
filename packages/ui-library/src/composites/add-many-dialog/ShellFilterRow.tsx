/**
 * The row under the search of every list choice (add-many, pick-one, scope),
 * always drawn: Group by (one selector), one chip per facet (Device type,
 * Device role, Area), the owner's own narrowing ("Show") and one X that clears
 * the search text and every facet. Wide: one row that WRAPS, never a sideways
 * scroll. Phone: every control is one compact trigger in a two-column grid that
 * opens the library's popover, which is a bottom sheet on a phone.
 */
import { ChevronDown, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { Checkbox } from '../../primitives/checkbox'
import { IconButton } from '../../primitives/icon-button'
import { Select } from '../../primitives/select'
import { useIsPhone } from '../../hooks/use-is-mobile'
import { Popover, PopoverContent, PopoverTrigger } from '../../primitives/popover'
import type { AddManyFacet, AddManyFacetSelection, AddManyGroupBy } from './add-many-model'

export interface FacetChoice {
  readonly facet: AddManyFacet
  readonly title: string
  readonly options: readonly {
    readonly value: string
    readonly count: number
  }[]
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
  /** True while the search has text or a facet is ticked. */
  readonly canClear: boolean
  /** Empties the search text and every facet. Group by and Show are not filters the X resets. */
  readonly onClearAll: () => void
}

function ClearAll({
  canClear,
  onClearAll,
  className,
}: {
  readonly canClear: boolean
  readonly onClearAll: () => void
  readonly className?: string
}): ReactNode {
  const t = useUiText()
  return (
    <IconButton
      variant="ghost"
      icon={X}
      data-testid="shell-clear-filters"
      aria-label={t('uiLibrary.addMany.clearAll', 'Clear filters')}
      disabled={!canClear}
      className={className}
      onClick={onClearAll}
    />
  )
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

function FacetList({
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
    <>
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
    </>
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
        <FacetList choice={choice} ticked={ticked} onToggle={onToggle} onClear={onClear} />
      </PopoverContent>
    </Popover>
  )
}

function PhoneChoice({
  title,
  valueText,
  active,
  testId,
  children,
}: {
  readonly title: string
  readonly valueText: string
  readonly active: boolean
  readonly testId: string
  readonly children: (close: () => void) => ReactNode
}): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <Popover className="block min-w-0" open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={title}
        data-testid={testId}
        className={cn(
          'flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-md border px-3 py-1 text-left text-xs',
          active
            ? 'border-primary bg-primary/10 text-foreground'
            : 'border-border bg-surface text-foreground',
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="block truncate text-foreground-muted">{title}</span>
          {valueText && (
            <span data-testid={`${testId}-value`} className="block truncate text-foreground">
              {valueText}
            </span>
          )}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="max-h-[70dvh] overscroll-contain p-2">
        <p className="px-2 pb-1 text-xs font-medium text-foreground-muted">{title}</p>
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}

function SingleList({
  title,
  options,
  selected,
  onPick,
}: {
  readonly title: string
  readonly options: readonly { readonly id: string; readonly label: string }[]
  readonly selected: string | undefined
  readonly onPick: (id: string) => void
}): ReactNode {
  return (
    <ul aria-label={title} className="flex flex-col">
      {options.map((option) => (
        <li key={option.id}>
          <Button
            variant={option.id === selected ? 'primary' : 'ghost'}
            aria-pressed={option.id === selected}
            className="min-h-11 w-full justify-start"
            onClick={() => onPick(option.id)}
          >
            {option.label}
          </Button>
        </li>
      ))}
    </ul>
  )
}

function PhoneFilterRow(props: ShellFilterRowProps): ReactNode {
  const t = useUiText()
  const { groupModes, groupBy, groupModeLabel, onGroupBy, facets, selection, shows } = props
  const groupTitle = t('uiLibrary.addMany.groupBy', 'Group by')
  const showTitle = t('uiLibrary.addMany.show', 'Show')
  const activeShow = shows.find((show) => show.id === props.activeShowId)
  return (
    <div
      role="toolbar"
      aria-label={t('uiLibrary.addMany.filters', 'Filters')}
      data-testid="shell-filter-row"
      data-layout="phone"
      className="grid min-w-0 grid-cols-2 gap-2"
    >
      {
        <PhoneChoice
          title={groupTitle}
          valueText={groupModeLabel(groupBy)}
          active={false}
          testId="shell-group-by"
        >
          {(close) => (
            <SingleList
              title={groupTitle}
              options={groupModes.map((mode) => ({
                id: mode,
                label: groupModeLabel(mode),
              }))}
              selected={groupBy}
              onPick={(id) => {
                const mode = groupModes.find((m) => m === id)
                if (mode) onGroupBy(mode)
                close()
              }}
            />
          )}
        </PhoneChoice>
      }
      {facets.map((choice) => {
        const ticked = selection[choice.facet]
        return (
          <PhoneChoice
            key={choice.facet}
            title={choice.title}
            valueText={ticked.length > 0 ? String(ticked.length) : ''}
            active={ticked.length > 0}
            testId={`shell-facet-${choice.facet}`}
          >
            {() => (
              <FacetList
                choice={choice}
                ticked={ticked}
                onToggle={(value) => props.onToggleFacetValue(choice.facet, value)}
                onClear={() => props.onClearFacet(choice.facet)}
              />
            )}
          </PhoneChoice>
        )
      })}
      {shows.length > 1 && (
        <PhoneChoice
          title={showTitle}
          valueText={activeShow?.label ?? ''}
          active={false}
          testId="shell-show"
        >
          {(close) => (
            <SingleList
              title={showTitle}
              options={shows}
              selected={props.activeShowId}
              onPick={(id) => {
                props.onShow(id)
                close()
              }}
            />
          )}
        </PhoneChoice>
      )}
      <ClearAll
        canClear={props.canClear}
        onClearAll={props.onClearAll}
        className="h-11 w-11 justify-self-end"
      />
    </div>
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
  canClear,
  onClearAll,
}: ShellFilterRowProps): ReactNode {
  const t = useUiText()
  const phone = useIsPhone()
  if (phone) {
    return (
      <PhoneFilterRow
        groupModes={groupModes}
        groupBy={groupBy}
        groupModeLabel={groupModeLabel}
        onGroupBy={onGroupBy}
        facets={facets}
        selection={selection}
        onToggleFacetValue={onToggleFacetValue}
        onClearFacet={onClearFacet}
        shows={shows}
        activeShowId={activeShowId}
        onShow={onShow}
        canClear={canClear}
        onClearAll={onClearAll}
      />
    )
  }
  const groupTitle = t('uiLibrary.addMany.groupBy', 'Group by')
  return (
    <div
      role="toolbar"
      aria-label={t('uiLibrary.addMany.filters', 'Filters')}
      data-testid="shell-filter-row"
      className="flex min-w-0 items-start gap-2"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex shrink-0 items-center gap-1.5 text-xs text-foreground-muted">
          {groupTitle}
          <Select
            data-testid="shell-group-by"
            aria-label={groupTitle}
            wrapperClassName="relative w-40"
            value={groupBy}
            disabled={groupModes.length < 2}
            options={groupModes.map((mode) => ({
              value: mode,
              label: groupModeLabel(mode),
            }))}
            onChange={(e) => {
              const mode = groupModes.find((m) => m === e.target.value)
              if (mode) onGroupBy(mode)
            }}
          />
        </label>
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
      <ClearAll canClear={canClear} onClearAll={onClearAll} className="shrink-0" />
    </div>
  )
}
