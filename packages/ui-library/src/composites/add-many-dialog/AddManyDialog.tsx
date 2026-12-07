/**
 * Draft-then-confirm multi-select of devices on the {@link SelectionShell}
 * (D1138): search, one Filters button, the list grouped (suggested first),
 * the picked items always in view. Nothing is saved until Confirm.
 *
 * The caller hands over the COMPATIBLE items only. An item that cannot be used
 * is not drawn, not counted and not offered behind a "show more" link; the
 * dialog has no way to ask for one. `lockedIds` are already part of the thing
 * being edited: drawn checked and disabled, never part of the draft.
 */
import { Check, Filter, Search } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { TEXT_SECTION_LABEL } from '../../lib/responsive'
import { Button } from '../../primitives/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../primitives/dialog'
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from '../../primitives/dropdown'
import { Input } from '../../primitives/input'
import type { DeviceListState } from '../device-picker/device-selection'
import {
  SelectionShell,
  SelectionShellGroup,
  SelectionShellRow,
} from '../selection-shell/SelectionShell'
import {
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

export interface AddManyDialogProps<Id extends AddManyId = number> {
  readonly open: boolean
  readonly title: string
  /** Compatible items only. */
  readonly items: readonly AddManyItem<Id>[]
  readonly listState: DeviceListState
  /** Already in: shown checked and disabled. */
  readonly lockedIds?: readonly Id[]
  readonly lockedNote?: string
  readonly suggestions?: AddManySuggestions<Id> | null
  /** A filter the list can be narrowed by; one entry or none draws no Filters button. */
  readonly filters?: readonly AddManyFilter[]
  readonly filterId?: string
  readonly onFilterChange?: (id: string) => void
  /** The line under the search (what the list is limited to). */
  readonly note?: string
  /** The confirm button's words for a count of picked items. */
  readonly confirmLabel: (count: number) => string
  /** Said instead of the generic line when the list FAILED (with the hub's reason). */
  readonly failedMessage?: string
  /** Said when there is nothing to offer at all (instead of "Nothing to add."). */
  readonly emptyMessage?: string
  readonly busy?: boolean
  readonly onConfirm: (ids: readonly Id[]) => void
  readonly onClose: () => void
  readonly testId?: string
}

export function AddManyDialog<Id extends AddManyId = number>({
  open,
  title,
  items,
  listState,
  lockedIds = [],
  lockedNote,
  suggestions = null,
  filters = [],
  filterId,
  onFilterChange,
  note,
  confirmLabel,
  failedMessage,
  emptyMessage,
  busy = false,
  onConfirm,
  onClose,
  testId,
}: AddManyDialogProps<Id>): ReactNode {
  const t = useUiText()
  const [picked, setPicked] = useState<readonly Id[]>([])
  const [query, setQuery] = useState('')
  const [groupBy, setGroupBy] = useState<AddManyGroupBy>('area')
  const [typeFilter, setTypeFilter] = useState<string | null>(null)
  const [areaFilter, setAreaFilter] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setPicked([])
      setQuery('')
      setGroupBy('area')
      setTypeFilter(null)
      setAreaFilter(null)
    }
  }, [open])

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
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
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
  const toggle = (id: Id): void =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const pickedItems = picked.flatMap((id) => {
    const item = byId.get(id)
    return item === undefined
      ? []
      : [
          {
            id,
            label: item.name,
            ...(item.detail !== undefined ? { detail: item.detail } : {}),
          },
        ]
  })
  const confirm = (): void => {
    if (picked.length > 0) onConfirm(picked)
  }

  const activeFilter = filters.find((f) => f.id === filterId) ?? filters[0]
  const groupModeLabel = (mode: AddManyGroupBy): string =>
    mode === 'area'
      ? t('uiLibrary.addMany.groupArea', 'Area')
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
              {sectionLabel(t('uiLibrary.addMany.area', 'Area'))}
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

  let list: ReactNode
  if (listState === 'pending') {
    list = (
      <p className="px-2 py-6 text-sm text-foreground-muted">
        {t('uiLibrary.addMany.loading', 'Loading…')}
      </p>
    )
  } else if (listState === 'failed') {
    list = (
      <p role="alert" className="px-2 py-6 text-sm text-warning">
        {failedMessage ??
          t('uiLibrary.addMany.failed', 'The hub did not return the list. Try again.')}
      </p>
    )
  } else if (items.length === 0) {
    list = (
      <p className="px-2 py-6 text-sm text-foreground-muted">
        {emptyMessage ?? t('uiLibrary.addMany.none', 'Nothing to add.')}
      </p>
    )
  } else if (groups.length === 0) {
    list = (
      <p className="px-2 py-6 text-sm text-foreground-muted" data-testid="add-many-no-match">
        {t('uiLibrary.addMany.noMatch', 'No match for the search and filters.')}
      </p>
    )
  } else {
    list = groups.map((group) => (
      <SelectionShellGroup
        key={group.key}
        title={group.title}
        count={group.items.length}
        actions={
          group.items.some((item) => !locked.has(item.id)) ? (
            <span className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('uiLibrary.addMany.groupAllLabel', 'Select all in {{group}}', {
                  group: group.title,
                })}
                onClick={() =>
                  setPicked((prev) =>
                    setGroupPicked(
                      prev,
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
                  setPicked((prev) =>
                    setGroupPicked(
                      prev,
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
              onToggle={() => toggle(item.id)}
            />
          )
        })}
      </SelectionShellGroup>
    ))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body" aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="p-2 sm:p-4">
          {open && (
            <SelectionShell
              testId={testId ?? 'add-many'}
              search={
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground-muted"
                    aria-hidden="true"
                  />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('uiLibrary.addMany.search', 'Search by name, area or type')}
                    aria-label={t('uiLibrary.addMany.searchLabel', 'Search')}
                    className="pl-7"
                  />
                </div>
              }
              {...(filterControl !== undefined ? { filters: filterControl } : {})}
              {...(note !== undefined ? { note } : {})}
              selected={pickedItems}
              onRemove={(id) => setPicked((prev) => prev.filter((x) => x !== id))}
              onClear={() => setPicked([])}
              emptyHint={t(
                'uiLibrary.addMany.emptyTray',
                'Nothing picked yet. Tick items in the list: they stay here while you scroll.',
              )}
              onConfirm={confirm}
              confirmLabel={confirmLabel(picked.length)}
              confirmDisabled={picked.length === 0 || busy}
              listLabel={title}
            >
              {list}
            </SelectionShell>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('uiLibrary.addMany.cancel', 'Cancel')}
          </Button>
          <Button disabled={picked.length === 0 || busy} onClick={confirm}>
            {confirmLabel(picked.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
