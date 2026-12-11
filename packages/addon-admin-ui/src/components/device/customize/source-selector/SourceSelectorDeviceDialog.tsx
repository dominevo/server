/**
 * The dialog around `SourceSelector kind="device"`: pick ONE device, then confirm
 * (a command row, a preset slot, a whole-capability link). The same
 * draft-then-confirm every other `SourceSelector` host has; the host owns what a
 * confirmed pick stores.
 */
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@dominevo/ui-library'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AssignmentCandidate, AssignmentFilter } from '../assignments/assignment-candidates'
import type { RoomSuggestions } from '../assignments/room-suggestions'
import type { Known } from '../known'
import { SourceSelector } from './SourceSelector'
import { useDeviceCandidates } from './SourceSelectorDevice'

export interface SourceSelectorDeviceDialogProps {
  readonly open: boolean
  readonly title: string
  readonly candidates: Known<readonly AssignmentCandidate[]>
  readonly filters?: readonly AssignmentFilter[]
  readonly room?: RoomSuggestions | null
  /** The device already chosen, shown picked when the dialog opens (Change). */
  readonly currentId?: number | null
  readonly confirmLabel: () => string
  readonly onConfirm: (picked: AssignmentCandidate) => void
  readonly onClose: () => void
}

export function SourceSelectorDeviceDialog({
  open,
  title,
  candidates,
  filters = [],
  room = null,
  currentId = null,
  confirmLabel,
  onConfirm,
  onClose,
}: SourceSelectorDeviceDialogProps): ReactNode {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<number | null>(currentId)
  const answered = useDeviceCandidates({ enabled: open, candidates, filters, room })
  const chosen = answered.find((c) => c.deviceId === picked)

  useEffect(() => {
    setPicked(open ? currentId : null)
  }, [open, currentId])

  const close = (): void => {
    setPicked(null)
    onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body" aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="p-2 sm:p-4">
          {open && (
            <SourceSelector
              kind="device"
              enabled={open}
              candidates={candidates}
              filters={filters}
              room={room}
              value={picked}
              onChange={setPicked}
            />
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {t('customize.picker.cancel')}
          </Button>
          <Button
            disabled={chosen === undefined}
            onClick={() => {
              if (chosen === undefined) return
              onConfirm(chosen)
              setPicked(null)
            }}
          >
            {confirmLabel()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
