/**
 * The device-only half of `SourceSelector`: ONE device chosen from the owner's
 * compatible candidates, no value step (a command row, a preset slot, a
 * whole-capability link, a trigger source). It is the library's `OneItemPicker`
 * shell (D1138) fed by the same candidate listing as the add-many dialog, so an
 * unusable device is never listed. The host owns the draft and the confirm.
 */
import { OneItemPicker } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AssignmentCandidate, AssignmentFilter } from '../assignments/assignment-candidates'
import type { RoomSuggestions } from '../assignments/room-suggestions'
import type { Known } from '../known'
import { useCandidateListing } from './use-candidate-listing'

export interface SourceSelectorDeviceProps {
  readonly kind: 'device'
  /** The list is only asked for while this holds (a closed dialog keeps its filter reset). */
  readonly enabled: boolean
  readonly candidates: Known<readonly AssignmentCandidate[]>
  readonly filters?: readonly AssignmentFilter[]
  readonly room?: RoomSuggestions | null
  /** The picked device id; null while nothing is picked. */
  readonly value: number | null
  readonly onChange: (id: number | null) => void
  readonly testId?: string
}

/** The candidates the selector offers, for a host that must resolve the picked id to its row. */
export function useDeviceCandidates(
  props: Pick<SourceSelectorDeviceProps, 'enabled' | 'candidates' | 'filters' | 'room'>,
): readonly AssignmentCandidate[] {
  return useCandidateListing(
    props.enabled,
    props.candidates,
    props.filters ?? [],
    props.room ?? null,
  ).answered
}

export function SourceSelectorDevice(props: SourceSelectorDeviceProps): ReactNode {
  const { t } = useTranslation()
  const listing = useCandidateListing(
    props.enabled,
    props.candidates,
    props.filters ?? [],
    props.room ?? null,
  )
  return (
    <OneItemPicker<number>
      items={listing.items}
      listState={listing.listState}
      value={props.value}
      onChange={props.onChange}
      suggestions={listing.suggestions}
      filters={listing.filters}
      {...(listing.filterId !== undefined ? { filterId: listing.filterId } : {})}
      onFilterChange={listing.onFilterChange}
      {...(listing.failedMessage !== undefined ? { failedMessage: listing.failedMessage } : {})}
      emptyMessage={t('customize.assign.none')}
      testId={props.testId ?? 'customize-device-picker'}
    />
  )
}
