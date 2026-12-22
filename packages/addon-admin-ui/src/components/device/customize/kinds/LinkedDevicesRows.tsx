/**
 * Linked devices (spec U7), as rows of the Customize table: the D648
 * `linked-devices` slot a host camera owns. Tracked = on camera timeline only —
 * notification stills follow the link alone. The list is edited in a local
 * draft (planning#675, D1098); Save writes the slot once, carrying the stamp it
 * was read at. Devices are added through the table's "+ Add" picker (the shared
 * device picker, with the room's suggestions), never ticked for the operator.
 */
import type { DeviceInfo } from '@dominevo/types'
import {
  Button,
  deviceTypeMetaOf,
  IconButton,
  InfoHint,
  type ReorderList,
  Switch,
  useDeviceExtensionListCandidates,
  useDeviceExtensionListSlots,
  useDeviceExtensionSetSlot,
  useUiText,
  useModalUrlOpenState,
  useReorderList,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { Sparkles, X } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type AssignmentCandidate,
  type CandidateDevice,
  candidateDetail,
} from '../assignments/assignment-candidates'
import { suggestedCount } from '../assignments/room-suggestions'
import { useRoomSuggestions } from '../assignments/use-room-suggestions'
import { useCandidateDevices } from '../assignments/use-source-candidates'
import { useDraftSection } from '../customize-draft'
import type { Known } from '../known'
import { SourceSelectorDevicesDialog } from '../source-selector/SourceSelectorDevicesDialog'
import { useConfirmRemove } from '../use-confirm-remove'
import { EmptyCollectionCell } from './EmptyCollectionCell'
import { LinkedNameCell } from './LinkedNameCell'
import { LinkedRowHandle } from './LinkedRowHandle'
import { reorderLabelsOf } from './reorder-labels'
import {
  type LinkedRow,
  type LinkedSlotValue,
  linkedCandidates,
  linkedRows,
  linkedSlotOf,
  orphanTrackedIds,
  sameLinkedValue,
  slotForValue,
  slotRelationOf,
  withLinked,
  withLinkedOrder,
  withoutLinked,
  withTracked,
} from './linked-devices-model'

export interface LinkedDeviceTableRow extends LinkedRow {
  readonly type: string | null
  readonly detail: string | null
  /** A stored opt-in whose device is no longer linked: shown to be untracked, never unlinked. */
  readonly orphan: boolean
}

export type LinkedDeviceHint = 'controls' | 'tracked'

export type LinkedDeviceTableLine =
  | { readonly kind: 'deviceSection'; readonly hints: readonly LinkedDeviceHint[] }
  | { readonly kind: 'devicePending' }
  | { readonly kind: 'deviceEmpty' }
  | { readonly kind: 'deviceNotice'; readonly message: string }
  | { readonly kind: 'deviceEntry'; readonly row: LinkedDeviceTableRow }

export function isLinkedDeviceLine(line: { readonly kind: string }): line is LinkedDeviceTableLine {
  return (
    line.kind === 'deviceSection' ||
    line.kind === 'devicePending' ||
    line.kind === 'deviceEmpty' ||
    line.kind === 'deviceNotice' ||
    line.kind === 'deviceEntry'
  )
}

export interface LinkedDevicesState {
  /** Nothing while the device hosts no slot or its slot is absent. */
  readonly lines: readonly LinkedDeviceTableLine[]
  /** The slot is read and not being saved: "+ Add" offers a device. */
  readonly canAdd: boolean
  readonly busy: boolean
  /** The slot carries a tracked opt-in: each row offers its switch. */
  readonly trackable: boolean
  /** The room's suggestions among the offered devices, drawn on the section line. */
  readonly suggestion: { readonly count: number; readonly location: string } | null
  /** The order of the picks, by hand: the handle of each row that can move. */
  readonly reorder: ReorderList<number>
  readonly openPicker: () => void
  readonly setTracked: (deviceId: number, tracked: boolean) => void
  /** Asks first, then drops the device from the draft. */
  readonly unlink: (row: LinkedDeviceTableRow) => void
  readonly dialog: ReactNode
}

/** Does a device host the linked-devices slot (a camera lists the devices it links)? */
export function hostsLinkedDevices(deviceType: string): boolean {
  return slotRelationOf('linked-devices', deviceType) === 'host'
}

function errorMessage(error: { readonly message: string } | null | undefined): string | null {
  return error === null || error === undefined ? null : error.message
}

/** `enabled` false: the device hosts no slot, so nothing is read for it. */
export function useLinkedDevices(device: DeviceInfo, enabled = true): LinkedDevicesState {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const confirmRemove = useConfirmRemove()
  const [picking, setPicking] = useModalUrlOpenState('sub', 'linked-devices')
  const [busy, setBusy] = useState(false)
  // The edited list, held until the tab's Save (planning#675); null = what the server holds.
  // The stamp is the one the list was read at when the first edit was made: a refetch that
  // brings someone else's change must be refused by the hub, not overwritten (D1098).
  const [edit, setEdit] = useState<{
    readonly value: LinkedSlotValue
    readonly stamp: number
  } | null>(null)
  const draft = edit === null ? null : edit.value
  const slots = useDeviceExtensionListSlots({ deviceId: device.id }, { enabled })
  const read = linkedSlotOf({
    status: slots.status,
    data: slots.data,
    error: errorMessage(slots.error) === null ? null : { message: errorMessage(slots.error) ?? '' },
  })
  const slotRef = read.kind === 'present' ? read.slot.slotRef : ''
  const shownSlot =
    read.kind === 'present' && draft !== null ? slotForValue(read.slot, draft, () => null) : null
  const shownIds =
    read.kind === 'present'
      ? [
          ...linkedRows(shownSlot ?? read.slot, draft ?? read.value).map((r) => r.deviceId),
          ...orphanTrackedIds(shownSlot ?? read.slot, draft ?? read.value),
        ]
      : []
  /** Holds an edit; one that equals the stored list is no edit, and a first edit pins the stamp. */
  const setDraft = (next: LinkedSlotValue | null): void => {
    if (next === null || (read.kind === 'present' && sameLinkedValue(next, read.value))) {
      setEdit(null)
      return
    }
    if (read.kind !== 'present') return
    const stamp = read.slot.updatedAt
    setEdit((prev) => ({ value: next, stamp: prev === null ? stamp : prev.stamp }))
  }
  const setSlot = useDeviceExtensionSetSlot()
  const commitRef = useRef<() => Promise<string | null>>(async () => null)
  useDraftSection('linked-devices', {
    label: t('customize.linked.title'),
    pendingCount: draft === null ? 0 : 1,
    save: () => commitRef.current(),
    discard: () => setDraft(null),
  })
  const fleet = useCandidateDevices(read.kind === 'present' && (picking || shownIds.length > 0))
  // The room's suggestions are counted on the section line, so the owner's candidates are read while it can add.
  const room = useRoomSuggestions(device.location, read.kind === 'present')
  const offered = useDeviceExtensionListCandidates(
    { deviceId: device.id, slotRef },
    { enabled: (picking || room !== null) && read.kind === 'present' },
  )
  const fleetById = new Map<number, CandidateDevice>(
    fleet.kind === 'known' ? fleet.value.map((d) => [d.id, d]) : [],
  )
  const linkedIds = new Set(shownIds)
  // Every candidate the owner offers, the linked ones included: the picker draws those locked.
  const pickerCandidates: Known<readonly AssignmentCandidate[]> =
    fleet.kind === 'unknown'
      ? fleet
      : offered.status === 'error'
        ? {
            kind: 'unknown',
            reason: errorMessage(offered.error) ?? t('helpers.customize.requestFailed'),
          }
        : fleet.kind === 'pending' || offered.status === 'pending' || offered.data === undefined
          ? { kind: 'pending' }
          : {
              kind: 'known',
              value: linkedCandidates(offered.data.candidates, fleetById),
            }
  // What can still be added: the room's count and the section's Add look at these only.
  const candidates: Known<readonly AssignmentCandidate[]> =
    pickerCandidates.kind === 'known'
      ? {
          kind: 'known',
          value: pickerCandidates.value.filter((c) => !linkedIds.has(c.deviceId)),
        }
      : pickerCandidates

  const value = read.kind === 'present' ? (draft ?? read.value) : null
  const trackable = value?.trackedDeviceIds !== undefined
  const named = (r: LinkedRow, orphan: boolean): LinkedDeviceTableRow => {
    const known = fleetById.get(r.deviceId)
    return {
      ...r,
      name: r.name ?? known?.name ?? null,
      type: known?.type ?? null,
      detail: known === undefined ? null : candidateDetail(known.integration, known.location),
      orphan,
    }
  }
  const rows: readonly LinkedDeviceTableRow[] =
    read.kind === 'present' && value !== null
      ? (() => {
          const rowSlot =
            draft === null
              ? read.slot
              : slotForValue(read.slot, value, (id) => fleetById.get(id)?.name ?? null)
          return [
            ...linkedRows(rowSlot, value).map((r) => named(r, false)),
            ...orphanTrackedIds(rowSlot, value).map((deviceId) =>
              named({ deviceId, name: null, health: 'ok', implied: false, tracked: true }, true),
            ),
          ]
        })()
      : []

  // The picks the operator can move, in the order shown. The camera's own accessories lead the
  // list and an orphaned opt-in trails it; neither is part of the order (planning#1461).
  const reorder = useReorderList({
    ids: rows.filter((r) => !r.implied && !r.orphan).map((r) => r.deviceId),
    labels: reorderLabelsOf(t),
    disabled: read.kind !== 'present' || busy,
    onReorder: (order) => {
      if (value !== null) setDraft(withLinkedOrder(value, order))
    },
  })

  /** The one write: the stamp the draft was built on, then the refetch that hands the next write its own. */
  commitRef.current = async (): Promise<string | null> => {
    if (draft === null || read.kind !== 'present') return null
    if (busy) return t('customize.saveInFlight')
    setBusy(true)
    try {
      await setSlot.mutateAsync({
        deviceId: device.id,
        slotRef: read.slot.slotRef,
        value: draft,
        expectedUpdatedAt: edit?.stamp ?? read.slot.updatedAt,
      })
      await slots.refetch()
      await queryClient.invalidateQueries({ queryKey: [['deviceManager']] })
      setDraft(null)
      return null
    } catch (err: unknown) {
      return err instanceof Error ? err.message : String(err)
    } finally {
      setBusy(false)
    }
  }

  const lines: readonly LinkedDeviceTableLine[] =
    read.kind === 'absent'
      ? []
      : read.kind === 'pending'
        ? [{ kind: 'deviceSection', hints: [] }, { kind: 'devicePending' }]
        : read.kind === 'unknown'
          ? [
              { kind: 'deviceSection', hints: [] },
              {
                kind: 'deviceNotice',
                message: t('customize.assign.unknown', { reason: read.reason }),
              },
            ]
          : [
              {
                kind: 'deviceSection',
                hints: [
                  ...(rows.some((r) => !r.orphan) ? ['controls' as const] : []),
                  ...(trackable ? ['tracked' as const] : []),
                ],
              },
              ...(fleet.kind === 'unknown'
                ? [
                    {
                      kind: 'deviceNotice' as const,
                      message: t('customize.assign.devicesUnreadable', { reason: fleet.reason }),
                    },
                  ]
                : []),
              ...(rows.length === 0
                ? [{ kind: 'deviceEmpty' as const }]
                : rows.map((row) => ({ kind: 'deviceEntry' as const, row }))),
            ]

  const canAdd = read.kind === 'present' && !busy
  return {
    lines,
    canAdd,
    busy,
    trackable,
    suggestion:
      room === null
        ? null
        : {
            count: suggestedCount(candidates, room, (c) => c.deviceId),
            location: room.location,
          },
    reorder,
    openPicker: () => setPicking(true),
    setTracked: (deviceId, tracked) => {
      if (value !== null) setDraft(withTracked(value, deviceId, tracked))
    },
    unlink: (row) => {
      if (value === null) return
      const name = row.name ?? `#${row.deviceId}`
      void confirmRemove(t('customize.linked.removeWhat', { name }), false).then((accepted) => {
        if (accepted) setDraft(withoutLinked(value, row.deviceId))
      })
    },
    dialog: (
      <>
        {reorder.liveRegion}
        <SourceSelectorDevicesDialog
          open={picking}
          title={t('customize.linked.pickTitle')}
          candidates={pickerCandidates}
          lockedIds={[...linkedIds]}
          lockedNote={t('customize.linked.alreadyLinked')}
          room={room}
          confirmLabel={(count) => t('customize.assign.addCount', { count })}
          onConfirm={(picked) => {
            setPicking(false)
            if (value !== null) {
              setDraft(
                withLinked(
                  value,
                  picked.map((c) => c.deviceId),
                ),
              )
            }
          }}
          onClose={() => setPicking(false)}
        />
      </>
    ),
  }
}

function Muted({ children }: { readonly children: ReactNode }): ReactNode {
  return <span className="text-xs text-foreground-subtle">{children}</span>
}

export function LinkedDeviceItem({
  line,
  reorder,
}: {
  readonly line: LinkedDeviceTableLine
  /** The list to order by hand; null while the table is filtered (a hidden row cannot be stepped over). */
  readonly reorder?: ReorderList<number> | null
}): ReactNode {
  const { t } = useTranslation()
  switch (line.kind) {
    case 'deviceSection':
      return (
        <span className="flex items-center gap-1 text-caption font-medium uppercase tracking-wide text-foreground-muted">
          {t('customize.table.section.linked')}
          {line.hints.map((hint) => (
            <InfoHint side="top" key={hint} testId={`linked-devices-hint-${hint}`}>
              {hint === 'controls'
                ? t('customize.linked.controlsAlways')
                : t('customize.linked.trackedHint')}
            </InfoHint>
          ))}
        </span>
      )
    case 'devicePending':
      return (
        <span role="status" className="text-xs text-foreground-subtle">
          {t('customize.assign.checking')}
        </span>
      )
    case 'deviceEmpty':
      return <EmptyCollectionCell />
    case 'deviceNotice':
      return (
        <span role="alert" className="text-xs text-warning break-words">
          {line.message}
        </span>
      )
    case 'deviceEntry':
      return (
        <div className="flex min-w-0 items-start gap-1">
          <LinkedRowHandle
            reorder={reorder}
            id={line.row.deviceId}
            name={line.row.name ?? `#${line.row.deviceId}`}
            fixed={line.row.implied || line.row.orphan}
          />
          <LinkedNameCell
            name={line.row.name}
            deviceId={line.row.deviceId}
            detail={line.row.detail}
          >
            {line.row.orphan && (
              <span className="text-caption text-foreground-subtle">
                {t('customize.linked.notLinked')}
              </span>
            )}
            <span
              className="text-caption text-foreground-subtle"
              data-testid={`linked-controls-${line.row.deviceId}`}
            >
              {t('customize.linked.controls')}: {line.row.orphan ? '—' : t('customize.linked.yes')}
            </span>
            {line.row.health !== 'ok' && (
              <span role="alert" className="text-caption text-warning">
                {t(`customize.linked.health.${line.row.health}`)}
              </span>
            )}
          </LinkedNameCell>
        </div>
      )
  }
}

export function LinkedDeviceValue({ line }: { readonly line: LinkedDeviceTableLine }): ReactNode {
  const uiText = useUiText()
  if (line.kind !== 'deviceEntry') return null
  return (
    <Muted>{line.row.type === null ? '—' : deviceTypeMetaOf(line.row.type, uiText).label}</Muted>
  )
}

export function LinkedDeviceSource({
  line,
  state,
}: {
  readonly line: LinkedDeviceTableLine
  readonly state: LinkedDevicesState
}): ReactNode {
  const { t } = useTranslation()
  if (line.kind !== 'deviceEntry' || !state.trackable) return null
  const { row } = line
  return (
    <label className="flex items-center gap-2 text-caption text-foreground-muted">
      {t('customize.linked.tracked')}
      <Switch
        checked={row.tracked}
        disabled={state.busy}
        aria-label={t('customize.linked.trackFor', { name: row.name ?? row.deviceId })}
        onCheckedChange={(next) => state.setTracked(row.deviceId, next)}
      />
    </label>
  )
}

/** The room suggestion beside the section's Add: the devices of the room not linked yet. */
export function LinkedDeviceSuggestion({
  state,
}: {
  readonly state: LinkedDevicesState
}): ReactNode {
  const { t } = useTranslation()
  const suggestion = state.suggestion
  if (suggestion === null || suggestion.count === 0) return null
  return (
    <Button variant="ghost" size="sm" onClick={state.openPicker}>
      <Sparkles className="h-3.5 w-3.5" aria-hidden />
      {t('customize.suggest.hint', { count: suggestion.count, location: suggestion.location })}
    </Button>
  )
}

export function LinkedDeviceButtons({
  line,
  state,
}: {
  readonly line: LinkedDeviceTableLine
  readonly state: LinkedDevicesState
}): ReactNode {
  const { t } = useTranslation()
  if (line.kind !== 'deviceEntry') return null
  const { row } = line
  if (row.implied || row.orphan) return null
  return (
    <IconButton
      icon={X}
      variant="ghost"
      size="sm"
      aria-label={t('customize.assign.removeNamed', { name: row.name ?? row.deviceId })}
      disabled={state.busy}
      onClick={(e) => {
        e.stopPropagation()
        state.unlink(row)
      }}
    />
  )
}
