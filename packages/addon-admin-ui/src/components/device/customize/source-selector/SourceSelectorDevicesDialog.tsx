/**
 * The dialog a Customize surface opens to link devices, on the library's
 * selection shells (D1138): adding many is the {@link AddManyDialog}, choosing
 * ONE device (a command row, a preset, a cap link) is the {@link OneItemPicker}.
 * Both list the candidates the owner's `requires` filter already narrowed (an
 * unusable device is never listed) and a draft the host confirms explicitly.
 */
import {
  AddManyDialog,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  OneItemPicker,
} from '@dominevo/ui-library'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AssignmentCandidate, AssignmentFilter } from '../assignments/assignment-candidates'
import type { RoomSuggestions } from '../assignments/room-suggestions'
import type { Known } from '../known'
import { useCandidateListing } from './use-candidate-listing'

/** How a dialog picks: `multi` is the add-many dialog, `single` the pick-one dialog. */
export type SourceSelectorDevicesSelection = 'single' | 'multi'

export interface SourceSelectorDevicesDialogProps {
  readonly open: boolean
  readonly title: string
  readonly selection: SourceSelectorDevicesSelection
  readonly candidates: Known<readonly AssignmentCandidate[]>
  readonly filters?: readonly AssignmentFilter[]
  readonly room?: RoomSuggestions | null
  /** `single` only: the device already chosen, shown picked when the dialog opens (Change). */
  readonly currentId?: number | null
  readonly confirmLabel: (count: number) => string
  readonly onConfirm: (picked: readonly AssignmentCandidate[]) => void
  readonly onClose: () => void
}

export function SourceSelectorDevicesDialog(props: SourceSelectorDevicesDialogProps): ReactNode {
  return props.selection === 'multi' ? (
    <AddManyCandidates {...props} />
  ) : (
    <PickOneCandidate {...props} />
  )
}

function AddManyCandidates({
  open,
  title,
  candidates,
  filters = [],
  room = null,
  confirmLabel,
  onConfirm,
  onClose,
}: SourceSelectorDevicesDialogProps): ReactNode {
  const listing = useCandidateListing(open, candidates, filters, room)
  return (
    <AddManyDialog
      open={open}
      title={title}
      items={listing.items}
      listState={listing.listState}
      {...(listing.failedMessage !== undefined ? { failedMessage: listing.failedMessage } : {})}
      suggestions={listing.suggestions}
      filters={listing.filters}
      {...(listing.filterId !== undefined ? { filterId: listing.filterId } : {})}
      onFilterChange={listing.onFilterChange}
      confirmLabel={confirmLabel}
      onConfirm={(ids) => {
        const chosen = listing.answered.filter((c) => ids.includes(c.deviceId))
        if (chosen.length > 0) onConfirm(chosen)
      }}
      onClose={onClose}
      testId="customize-device-picker"
    />
  )
}

function PickOneCandidate({
  open,
  title,
  candidates,
  filters = [],
  room = null,
  currentId = null,
  confirmLabel,
  onConfirm,
  onClose,
}: SourceSelectorDevicesDialogProps): ReactNode {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<number | null>(currentId)
  const listing = useCandidateListing(open, candidates, filters, room)
  const chosen = listing.answered.find((c) => c.deviceId === picked)

  useEffect(() => {
    setPicked(open ? currentId : null)
  }, [open, currentId])

  const close = (): void => {
    setPicked(null)
    onClose()
  }
  const confirm = (): void => {
    if (chosen === undefined) return
    onConfirm([chosen])
    setPicked(null)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body" aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="p-2 sm:p-4">
          {open && (
            <OneItemPicker<number>
              items={listing.items}
              listState={listing.listState}
              value={picked}
              onChange={setPicked}
              suggestions={listing.suggestions}
              filters={listing.filters}
              {...(listing.filterId !== undefined ? { filterId: listing.filterId } : {})}
              onFilterChange={listing.onFilterChange}
              {...(listing.failedMessage !== undefined
                ? { failedMessage: listing.failedMessage }
                : {})}
              emptyMessage={t('customize.assign.none')}
              testId="customize-device-picker"
            />
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {t('customize.picker.cancel')}
          </Button>
          <Button disabled={chosen === undefined} onClick={confirm}>
            {confirmLabel(chosen === undefined ? 0 : 1)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
