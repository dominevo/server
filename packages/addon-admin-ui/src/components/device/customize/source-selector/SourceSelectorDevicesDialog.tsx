/**
 * The dialog a Customize surface opens to link devices. Adding many is the
 * library's {@link AddManyDialog}: a draft the host confirms explicitly, over
 * the candidates the owner's `requires` filter already narrowed (an unusable
 * device is never listed). Choosing ONE device (a command row, a preset, a cap
 * link) is still the `SourceSelector` device step in a dialog of its own.
 */
import {
  AddManyDialog,
  type AddManyItem,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  resolveDeviceLabel,
  useDeviceNameIndex,
  useDeviceNameNouns,
} from '@dominevo/ui-library'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type AssignmentCandidate,
  type AssignmentFilter,
  filterCandidates,
} from '../assignments/assignment-candidates'
import { type RoomSuggestions, splitByRoom } from '../assignments/room-suggestions'
import type { Known } from '../known'
import { SourceSelector } from './SourceSelector'
import type { SourceSelectorDevicesSelection } from './SourceSelectorDevices'

export interface SourceSelectorDevicesDialogProps {
  readonly open: boolean
  readonly title: string
  readonly selection: SourceSelectorDevicesSelection
  readonly candidates: Known<readonly AssignmentCandidate[]>
  readonly filters?: readonly AssignmentFilter[]
  readonly room?: RoomSuggestions | null
  readonly confirmLabel: (count: number) => string
  readonly onConfirm: (picked: readonly AssignmentCandidate[]) => void
  readonly onClose: () => void
}

/** The area a candidate reads as: the last part of "Home Assistant · Porch". */
function groupOf(candidate: AssignmentCandidate): string | undefined {
  if (candidate.detail === null) return undefined
  return candidate.detail.includes(' · ')
    ? (candidate.detail.split(' · ').at(-1) ?? undefined)
    : candidate.detail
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
  const { t } = useTranslation()
  const index = useDeviceNameIndex()
  const nouns = useDeviceNameNouns()
  const [filterId, setFilterId] = useState<string | null>(null)
  const filter = filters.find((f) => f.id === filterId) ?? filters[0] ?? null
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
      ...(c.meta !== null ? { type: c.meta } : {}),
    }
  })

  useEffect(() => {
    if (!open) setFilterId(null)
  }, [open])

  return (
    <AddManyDialog
      open={open}
      title={title}
      items={items}
      listState={
        candidates.kind === 'pending'
          ? 'pending'
          : candidates.kind === 'unknown'
            ? 'failed'
            : 'answered'
      }
      {...(candidates.kind === 'unknown'
        ? {
            failedMessage: t('customize.assign.unknown', {
              reason: candidates.reason,
            }),
          }
        : {})}
      suggestions={
        room === null
          ? null
          : {
              heading: t('customize.suggest.heading', {
                location: room.location,
              }),
              ids: suggested.map((c) => c.deviceId),
            }
      }
      filters={filters.map((f) => ({ id: f.id, label: t(f.labelKey) }))}
      {...(filter !== null ? { filterId: filter.id } : {})}
      onFilterChange={setFilterId}
      confirmLabel={confirmLabel}
      onConfirm={(ids) => {
        const chosen = answered.filter((c) => ids.includes(c.deviceId))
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
  filters,
  room = null,
  confirmLabel,
  onConfirm,
  onClose,
}: SourceSelectorDevicesDialogProps): ReactNode {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<readonly number[]>([])
  const answered = candidates.kind === 'known' ? candidates.value : []
  const pickedCandidates = answered.filter((c) => picked.includes(c.deviceId))

  useEffect(() => {
    if (!open) setPicked([])
  }, [open])

  const close = (): void => {
    setPicked([])
    onClose()
  }
  const confirmWith = (chosen: readonly AssignmentCandidate[]): void => {
    if (chosen.length === 0) return
    onConfirm(chosen)
    setPicked([])
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent width="lg" placement="sheet-on-mobile" scroll="body" aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2 p-2 sm:p-4">
          <SourceSelector
            kind="devices"
            candidates={candidates}
            {...(filters !== undefined ? { filters } : {})}
            room={room}
            picked={picked}
            onPickedChange={setPicked}
            onChoose={confirmWith}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {t('customize.picker.cancel')}
          </Button>
          <Button
            disabled={pickedCandidates.length === 0}
            onClick={() => confirmWith(pickedCandidates)}
          >
            {confirmLabel(pickedCandidates.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
