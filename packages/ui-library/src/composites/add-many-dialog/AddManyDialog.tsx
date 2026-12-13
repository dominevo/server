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
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { Button } from '../../primitives/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../primitives/dialog'
import type { DeviceListState } from '../device-picker/device-selection'
import { SelectionShell } from '../selection-shell/SelectionShell'
import type { ShellLayout } from '../selection-shell/use-container-layout'
import type { AddManyId, AddManyItem } from './add-many-model'
import {
  type AddManyFilter,
  type AddManySuggestions,
  ShellGroups,
  useShellListing,
} from './ShellListing'

export type { AddManyFilter, AddManySuggestions }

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
  const [shellLayout, setShellLayout] = useState<ShellLayout>('wide')

  useEffect(() => {
    if (!open) setPicked([])
  }, [open])

  const listing = useShellListing<Id>({
    items,
    lockedIds,
    suggestions,
    filters,
    ...(filterId !== undefined ? { filterId } : {}),
    ...(onFilterChange !== undefined ? { onFilterChange } : {}),
    active: open,
  })
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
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
  } else if (listing.groups.length === 0) {
    list = (
      <p className="px-2 py-6 text-sm text-foreground-muted" data-testid="add-many-no-match">
        {t('uiLibrary.addMany.noMatch', 'No match for the search and filters.')}
      </p>
    )
  } else {
    list = (
      <ShellGroups
        groups={listing.groups}
        locked={listing.locked}
        {...(lockedNote !== undefined ? { lockedNote } : {})}
        picked={picked}
        onToggle={toggle}
        onPickedChange={setPicked}
      />
    )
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
              search={listing.search}
              filters={listing.filterControl}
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
              onLayoutChange={setShellLayout}
              listLabel={title}
            >
              {list}
            </SelectionShell>
          )}
        </DialogBody>
        {/* On the phone layout the shell's own bar is the only action bar; Cancel is the close X. */}
        {shellLayout !== 'phone' && (
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              {t('uiLibrary.addMany.cancel', 'Cancel')}
            </Button>
            <Button disabled={picked.length === 0 || busy} onClick={confirm}>
              {confirmLabel(picked.length)}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
