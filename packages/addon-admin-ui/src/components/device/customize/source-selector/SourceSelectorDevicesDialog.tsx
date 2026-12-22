/**
 * The dialog a Customize surface opens to ADD MANY devices on the library's
 * selection shells (D1138): the {@link AddManyDialog} over the candidates the
 * owner's `requires` filter already narrowed (an unusable device is never
 * listed), confirmed explicitly. Choosing ONE device is `SourceSelector
 * kind="device"` (`SourceSelectorDeviceDialog`).
 */
import { AddManyDialog } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import type { AssignmentCandidate, AssignmentFilter } from '../assignments/assignment-candidates'
import type { RoomSuggestions } from '../assignments/room-suggestions'
import type { Known } from '../known'
import { useCandidateListing } from './use-candidate-listing'

export interface SourceSelectorDevicesDialogProps {
  readonly open: boolean
  readonly title: string
  readonly candidates: Known<readonly AssignmentCandidate[]>
  readonly filters?: readonly AssignmentFilter[]
  readonly room?: RoomSuggestions | null
  /** Candidates already part of what is edited: drawn checked and disabled, never returned. */
  readonly lockedIds?: readonly number[]
  /** Why those rows are locked ("Already linked"). */
  readonly lockedNote?: string
  readonly confirmLabel: (count: number) => string
  readonly onConfirm: (picked: readonly AssignmentCandidate[]) => void
  readonly onClose: () => void
}

export function SourceSelectorDevicesDialog({
  open,
  title,
  candidates,
  filters = [],
  room = null,
  lockedIds,
  lockedNote,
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
      {...(lockedIds !== undefined ? { lockedIds } : {})}
      {...(lockedNote !== undefined ? { lockedNote } : {})}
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
