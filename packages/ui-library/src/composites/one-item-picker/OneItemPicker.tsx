/**
 * "Pick one" on the {@link SelectionShell} (D1138): search, one Filters button,
 * the list scrolling INSIDE its box, the pick always in view with a remove
 * control. Choosing a row replaces the pick; the caller owns it.
 *
 * The caller hands over the COMPATIBLE items only. An item that cannot be used
 * is never listed, never counted and never offered. A pick the list does not
 * draw (a device removed since it was saved) stays in the tray, named by what
 * it is, so it can still be removed or replaced.
 */
import { type ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text'
import type { AddManyId, AddManyItem } from '../add-many-dialog/add-many-model'
import {
  type AddManyFilter,
  type AddManySuggestions,
  ShellGroups,
  useShellListing,
} from '../add-many-dialog/ShellListing'
import type { DeviceListState } from '../device-picker/device-selection'
import {
  orphanDeviceLabel,
  type PickerNoun,
  pickerNounPluralLabel,
} from '../device-picker/device-selection-rows'
import { SelectionShell, type SelectionShellItem } from '../selection-shell/SelectionShell'

export interface OneItemPickerProps<Id extends AddManyId = number> {
  /** Compatible items only. */
  readonly items: readonly AddManyItem<Id>[]
  /** Whether `items` ANSWERED (D315): a pending list names nothing absent. */
  readonly listState: DeviceListState
  /** The pick, or null. Shown in the tray even when the list does not offer it. */
  readonly value: Id | null
  readonly onChange: (next: Id | null) => void
  readonly noun?: PickerNoun
  readonly suggestions?: AddManySuggestions<Id> | null
  readonly filters?: readonly AddManyFilter[]
  readonly filterId?: string
  readonly onFilterChange?: (id: string) => void
  /** The line under the search (what the list is limited to). */
  readonly note?: string
  /** Said instead of the generic line when the list FAILED. */
  readonly failedMessage?: string
  /** Said when there is nothing to offer at all. */
  readonly emptyMessage?: string
  /** Shown in the tray while nothing is picked. */
  readonly emptyHint?: string
  /** Fill a host with a definite height instead of capping the box. */
  readonly fill?: boolean
  readonly testId?: string
}

export function OneItemPicker<Id extends AddManyId = number>({
  items,
  listState,
  value,
  onChange,
  noun = 'device',
  suggestions = null,
  filters = [],
  filterId,
  onFilterChange,
  note,
  failedMessage,
  emptyMessage,
  emptyHint,
  fill = false,
  testId,
}: OneItemPickerProps<Id>): ReactNode {
  const t = useUiText()
  const listing = useShellListing<Id>({
    items,
    suggestions,
    filters,
    ...(filterId !== undefined ? { filterId } : {}),
    ...(onFilterChange !== undefined ? { onFilterChange } : {}),
  })
  const plural = pickerNounPluralLabel(noun, t)
  const picked = ((): readonly SelectionShellItem[] => {
    if (value === null) return []
    const item = items.find((candidate) => candidate.id === value)
    if (item !== undefined) {
      return [
        {
          id: value,
          label: item.name,
          ...(item.detail !== undefined ? { detail: item.detail } : {}),
        },
      ]
    }
    // Only an ANSWERED list proves the pick is gone; a pending one names nothing absent.
    return [
      {
        id: value,
        label:
          listState === 'answered'
            ? orphanDeviceLabel({ id: value, removed: false }, noun, t)
            : String(value),
        tone: 'warning',
      },
    ]
  })()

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
        {failedMessage ??
          t('uiLibrary.oneItem.failed', 'The hub did not return the list. Try again.')}
      </p>
    )
  } else if (items.length === 0) {
    body = (
      <p className="px-2 py-6 text-sm text-foreground-muted">
        {emptyMessage ??
          t('uiLibrary.devicePicker.noneAvailable', 'No {{plural}} available.', { plural })}
      </p>
    )
  } else if (listing.groups.length === 0) {
    body = (
      <p className="px-2 py-6 text-sm text-foreground-muted" data-testid="one-item-no-match">
        {t('uiLibrary.addMany.noMatch', 'No match for the search and filters.')}
      </p>
    )
  } else {
    body = (
      <ShellGroups
        single
        groups={listing.groups}
        locked={listing.locked}
        picked={value === null ? [] : [value]}
        onToggle={(id) => onChange(id)}
        onPickedChange={() => undefined}
      />
    )
  }

  return (
    <SelectionShell
      testId={testId ?? 'one-item-picker'}
      search={listing.search}
      {...(listing.filterControl !== undefined ? { filters: listing.filterControl } : {})}
      {...(note !== undefined ? { note } : {})}
      selected={picked}
      onRemove={() => onChange(null)}
      emptyHint={
        emptyHint ??
        t('uiLibrary.oneItem.emptyTray', 'Nothing picked yet. Choose one from the list.')
      }
      listLabel={plural}
      fill={fill}
    >
      {body}
    </SelectionShell>
  )
}
