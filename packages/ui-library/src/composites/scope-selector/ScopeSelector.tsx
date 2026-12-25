/**
 * "All, or only some": the scope control every rule, grant and filter shares
 * (D1138). A row of choices on top (All | Only these | All except these, or
 * All | By type | By room | Chosen), and under the active one either a
 * sentence saying what it means or a list on the {@link SelectionShell}: search,
 * one Filters button, the list scrolling INSIDE its box, the picked items always
 * in view each with a remove control.
 *
 * It holds no selection: the caller owns the draft and the active choice, and
 * hands over the COMPATIBLE items only. An item that cannot be used is never
 * listed, never counted and never offered; a stored id the list does not draw
 * is still a removable row in the tray (D49), named by what the answered fleet
 * says about it (D315).
 */
import { type ReactNode, useMemo, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { type AddManyId, type AddManyItem } from '../add-many-dialog/add-many-model'
import { ShellGroups, useShellListing } from '../add-many-dialog/ShellListing'
import type { PickerFleetView } from '../device-picker/device-fleet-view'
import {
  type DeviceListState,
  emptyDevicesWidens,
  offListSelections,
} from '../device-picker/device-selection'
import {
  DevicesWidenWarning,
  noItemsSentence,
  orphanDeviceLabel,
  type PickerNoun,
  pickerNounLabel,
  pickerNounPluralLabel,
} from '../device-picker/device-selection-rows'
import { SegmentedChoice } from '../step-inspector/segmented-choice'
import { SelectionShell, type SelectionShellItem } from '../selection-shell/SelectionShell'

export interface ScopeOption<O extends string = string> {
  readonly id: O
  readonly label: string
  readonly testId?: string
}

/** The list under an active choice that picks items. */
export interface ScopeListProps<Id extends AddManyId> {
  /** Compatible items only. */
  readonly items: readonly AddManyItem<Id>[]
  /** Whether `items` ANSWERED (D315): a pending list names nothing absent. */
  readonly listState: DeviceListState
  /** What an off-list id is judged against; defaults to the list itself. */
  readonly fleet?: PickerFleetView<Id>
  readonly noun: PickerNoun
  readonly value: readonly Id[]
  readonly onChange: (next: Id[]) => void
  /** An empty list of picks means EVERY item: the tray says so, and warns on widening. */
  readonly emptyMeansAll?: boolean
  /** What an empty list of picks reads as when it does not mean "every item". */
  readonly emptyLabel?: string
  /** Whether the saved value had items: the widening warning survives a remount. */
  readonly savedHadItems?: boolean
  /** Said under the search (what the list is limited to). */
  readonly note?: string
  /** Said when the list has nothing at all to offer. */
  readonly emptyMessage?: string
  readonly searchPlaceholder?: string
  /** What the items are grouped by when it is not an area (Camera for zones, Category for classes). */
  readonly groupLabel?: string
  /**
   * Items of a kind that never carries a type, a role or an area (people): only the search is drawn.
   * A list of devices keeps its filter row even when there is nothing to choose (D1158).
   */
  readonly searchOnly?: boolean
  /** A test hook on the list's box. */
  readonly testId?: string
}

export interface ScopeSelectorProps<Id extends AddManyId, O extends string = string> {
  readonly options: readonly ScopeOption<O>[]
  readonly active: O
  readonly onActiveChange: (id: O) => void
  /** The choices' accessible name ("Which devices"). */
  readonly ariaLabel: string
  /** What the active choice means when it has no list (All). */
  readonly allNote?: ReactNode
  /** The active choice's list. Absent: `allNote` (or `custom`) is drawn instead. */
  readonly list?: ScopeListProps<Id>
  /** A control that is not a list of known items (a typed list of labels). */
  readonly custom?: ReactNode
  /** Notices under the control (what Save will clear, legacy exclusions). */
  readonly notices?: ReactNode
  readonly testId?: string
}

/**
 * The list on its own, without the choices row: for a field whose scope is
 * simply "these ones" (a camera list, nodes, packages). Same shell, same
 * orphan and widening handling as under {@link ScopeSelector}.
 */
export function ScopeList<Id extends AddManyId>({
  items,
  listState,
  fleet,
  noun,
  value,
  onChange,
  emptyMeansAll = false,
  emptyLabel,
  savedHadItems = false,
  note,
  emptyMessage,
  searchPlaceholder,
  groupLabel,
  searchOnly = false,
  testId,
}: ScopeListProps<Id>): ReactNode {
  const t = useUiText()
  const [hadItems, setHadItems] = useState(savedHadItems || value.length > 0)
  if (value.length > 0 && !hadItems) setHadItems(true)
  const listing = useShellListing<Id>({
    items,
    ...(searchPlaceholder !== undefined ? { searchPlaceholder } : {}),
    ...(groupLabel !== undefined ? { areaLabel: groupLabel } : {}),
  })
  const judge: PickerFleetView<Id> = fleet ?? {
    state: listState,
    devices: listState === 'answered' ? items : undefined,
  }
  const picked: readonly SelectionShellItem[] = useMemo(() => {
    const byId = new Map(items.map((item) => [item.id, item]))
    const orphans = new Map(
      offListSelections(value, items, judge.devices, judge.state).map((row) => [row.id, row]),
    )
    const rows = value.map((id): SelectionShellItem => {
      const item = byId.get(id)
      if (item !== undefined) {
        return {
          id,
          label: item.name,
          ...(item.detail !== undefined ? { detail: item.detail } : {}),
        }
      }
      return {
        id,
        label: orphanDeviceLabel(orphans.get(id) ?? { id, removed: false }, noun, t),
        tone: 'warning',
      }
    })
    // A pick the list no longer offers leads, so a narrow strip shows it unexpanded.
    return [
      ...rows.filter((row) => row.tone === 'warning'),
      ...rows.filter((row) => row.tone !== 'warning'),
    ]
  }, [items, value, judge.devices, judge.state, noun, t])

  const toggle = (id: Id): void =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  const widening = emptyDevicesWidens(emptyMeansAll, value.length, hadItems)
  const plural = pickerNounPluralLabel(noun, t)

  let body: ReactNode
  if (listState === 'pending') {
    body = (
      <p className="px-2 py-6 text-sm text-foreground-muted">
        {t('uiLibrary.devicePicker.loading', 'Loading {{noun}}…', { noun: plural })}
      </p>
    )
  } else if (listState === 'failed') {
    body = (
      <p role="alert" className="px-2 py-6 text-sm text-warning">
        {t(
          'uiLibrary.devicePicker.failed',
          'The hub did not return its {{noun}} — selected ones are listed by id so they can still be removed.',
          { noun: noun === 'camera' ? pickerNounPluralLabel('device', t) : plural },
        )}
      </p>
    )
  } else if (items.length === 0) {
    body = (
      <p className="px-2 py-6 text-sm text-foreground-muted">
        {emptyMessage ?? noItemsSentence(noun, emptyMeansAll && value.length === 0, t)}
      </p>
    )
  } else if (listing.groups.length === 0) {
    body = (
      <p className="px-2 py-6 text-sm text-foreground-muted" data-testid="scope-no-match">
        {t('uiLibrary.addMany.noMatch', 'No match for the search and filters.')}
      </p>
    )
  } else {
    body = (
      <ShellGroups
        groups={listing.groups}
        locked={listing.locked}
        picked={value}
        onToggle={toggle}
        onPickedChange={(next) => onChange([...next])}
      />
    )
  }

  const trayEmpty =
    emptyLabel ??
    (emptyMeansAll
      ? t('uiLibrary.devicePicker.everyNoRestriction', 'Every {{noun}} — no restriction', {
          noun: pickerNounLabel(noun, t),
        })
      : t('uiLibrary.devicePicker.noneSelected', 'None selected'))

  const shell = (
    <>
      <SelectionShell
        testId="scope-selector-list"
        search={listing.search}
        {...(!searchOnly && { filters: listing.filterControl })}
        {...(note !== undefined ? { note } : {})}
        selected={picked}
        onRemove={(id) => onChange(value.filter((x) => x !== id))}
        onClear={() => onChange([])}
        emptyHint={trayEmpty}
        listLabel={plural}
      >
        {body}
      </SelectionShell>
      {widening && <DevicesWidenWarning noun={noun} />}
    </>
  )
  return testId === undefined ? shell : <div data-testid={testId}>{shell}</div>
}

export function ScopeSelector<Id extends AddManyId, O extends string = string>({
  options,
  active,
  onActiveChange,
  ariaLabel,
  allNote,
  list,
  custom,
  notices,
  testId,
}: ScopeSelectorProps<Id, O>): ReactNode {
  return (
    <div className="mt-1 space-y-1.5" data-testid={testId}>
      <SegmentedChoice
        label={ariaLabel}
        value={active}
        options={options.map((option) => ({
          value: option.id,
          label: option.label,
          ...(option.testId !== undefined ? { testId: option.testId } : {}),
        }))}
        onChange={onActiveChange}
      />
      {list !== undefined ? (
        <ScopeList {...list} key={active} />
      ) : custom !== undefined ? (
        custom
      ) : (
        allNote !== undefined && <p className="text-caption text-foreground-subtle">{allNote}</p>
      )}
      {notices}
    </div>
  )
}
