/**
 * What a candidate dialog hands the library's selection shells: the owner's
 * compatible candidates as `AddManyItem`s (named like every other device list,
 * the room's candidates suggested first), the kind filter and the list state.
 * Shared by the add-many and the pick-one dialog so both list the same way.
 */
import {
  type AddManyFilter,
  type AddManyItem,
  type AddManySuggestions,
  type DeviceListState,
  deviceRoleLabel,
  deviceTypeLabel,
  resolveDeviceLabel,
  useDeviceNameIndex,
  useDeviceNameNouns,
  useUiText,
} from '@dominevo/ui-library'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type AssignmentCandidate,
  type AssignmentFilter,
  filterCandidates,
} from '../assignments/assignment-candidates'
import { type RoomSuggestions, splitByRoom } from '../assignments/room-suggestions'
import type { Known } from '../known'

export interface CandidateListing {
  readonly answered: readonly AssignmentCandidate[]
  readonly items: readonly AddManyItem<number>[]
  readonly listState: DeviceListState
  readonly suggestions: AddManySuggestions<number> | null
  readonly filters: readonly AddManyFilter[]
  readonly filterId: string | undefined
  readonly onFilterChange: (id: string) => void
  /** The sentence for a list that FAILED, with the hub's reason. */
  readonly failedMessage: string | undefined
}

/** The area a candidate reads as: the last part of "Home Assistant · Porch". */
function groupOf(candidate: AssignmentCandidate): string | undefined {
  if (candidate.detail === null) return undefined
  return candidate.detail.includes(' · ')
    ? (candidate.detail.split(' · ').at(-1) ?? undefined)
    : candidate.detail
}

export function useCandidateListing(
  open: boolean,
  candidates: Known<readonly AssignmentCandidate[]>,
  filterList: readonly AssignmentFilter[],
  room: RoomSuggestions | null,
): CandidateListing {
  const { t } = useTranslation()
  const uiText = useUiText()
  const index = useDeviceNameIndex()
  const nouns = useDeviceNameNouns()
  const [filterId, setFilterId] = useState<string | null>(null)
  const filter = filterList.find((f) => f.id === filterId) ?? filterList[0] ?? null
  const answered = useMemo(
    () => (candidates.kind === 'known' ? candidates.value : []),
    [candidates],
  )
  const labelOf = (c: AssignmentCandidate): string => {
    const known = index?.byId.get(c.deviceId)
    return known === undefined ? c.name : resolveDeviceLabel(known, 'compact', index, nouns)
  }
  // The room's candidates are suggested whatever the filter says; the filter narrows the rest.
  const suggested = splitByRoom(answered, room, (c) => c.deviceId).suggested
  const visible = filterCandidates(answered, '', filter)
  const shown = [
    ...suggested,
    ...visible.filter((c) => !suggested.some((s) => s.deviceId === c.deviceId)),
  ]
  const items: readonly AddManyItem<number>[] = shown.map((c) => {
    const group = groupOf(c)
    const name = labelOf(c)
    const container = room?.containers.get(c.deviceId)
    const inContainer =
      container === undefined || name.includes(container)
        ? null
        : t('customize.suggest.in', { container })
    const detail = [inContainer, c.detail]
      .filter((part): part is string => part !== null)
      .join(' · ')
    return {
      id: c.deviceId,
      name,
      ...(detail !== '' ? { detail } : {}),
      ...(group !== undefined ? { group } : {}),
      // The device's own type; the cap it is read through only when the type is unknown.
      ...(c.deviceType !== undefined
        ? { type: deviceTypeLabel(c.deviceType, uiText) }
        : c.meta !== null
          ? { type: c.meta }
          : {}),
      ...(c.role !== undefined ? { role: deviceRoleLabel(c.role, uiText) } : {}),
      ...(c.integration !== undefined ? { integration: c.integration } : {}),
    }
  })

  useEffect(() => {
    if (!open) setFilterId(null)
  }, [open])

  return {
    answered,
    items,
    listState:
      candidates.kind === 'pending'
        ? 'pending'
        : candidates.kind === 'unknown'
          ? 'failed'
          : 'answered',
    suggestions:
      room === null
        ? null
        : {
            heading: t('customize.suggest.heading', { location: room.location }),
            ids: suggested.map((c) => c.deviceId),
          },
    filters: filterList.map((f) => ({ id: f.id, label: t(f.labelKey) })),
    filterId: filter?.id,
    onFilterChange: setFilterId,
    failedMessage:
      candidates.kind === 'unknown'
        ? t('customize.assign.unknown', { reason: candidates.reason })
        : undefined,
  }
}
