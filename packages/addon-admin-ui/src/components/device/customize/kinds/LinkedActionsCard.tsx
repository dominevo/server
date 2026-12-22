/**
 * Linked actions (D356), as rows of the Customize table. Nothing is linked
 * on its own; the picker lists what exists and the operator ticks. Reads and
 * writes `actions.getLinks` / `actions.setLinks`.
 */
import type { DeviceInfo, PickableEntity } from '@dominevo/types'
import {
  Badge,
  IconButton,
  useActionsGetLinks,
  useActionsRun,
  useActionsSetLinks,
  usePickableEntitiesList,
  InfoHint,
  type ReorderList,
  reorderSubset,
  useReorderList,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { Play, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDraftSection } from '../customize-draft'
import { SourceSelectorActionsDialog } from '../source-selector/SourceSelectorActionsDialog'
import { useConfirmRemove } from '../use-confirm-remove'
import { LinkedRowHandle } from './LinkedRowHandle'
import { reorderLabelsOf } from './reorder-labels'

/** An action as the picker source returns it (planning#1348). */
export type LinkedAction = Extract<PickableEntity, { kind: 'action' }>

export interface LinkedActionsState {
  readonly ready: boolean
  readonly rows: readonly LinkedAction[]
  /** The actions that can still be linked: the section's Add offers one only while this is not empty. */
  readonly available: readonly LinkedAction[]
  /** Every action the picker lists, the linked ones included (drawn ticked and disabled). */
  readonly pickable: readonly LinkedAction[]
  /** The order of the linked actions, by hand: the handle of each row. */
  readonly reorder: ReorderList<string>
  /** The action list could not be read: an unanswered list, never "no actions" (D315). */
  readonly unreadable: boolean
  readonly error: string | null
  readonly saving: boolean
  readonly running: boolean
  readonly deviceName: string
  readonly openPicker: () => void
  readonly unlink: (id: string) => void
  readonly run: (id: string) => void
  readonly dialog: ReactNode
}

export type LinkedActionTableLine =
  | { readonly kind: 'actionSection' }
  | { readonly kind: 'actionPending' }
  | { readonly kind: 'actionEmpty' }
  | { readonly kind: 'actionUnreadable' }
  | { readonly kind: 'actionError'; readonly message: string }
  | { readonly kind: 'actionEntry'; readonly entry: LinkedAction }

export function linkedActionTableLines(
  state: Pick<LinkedActionsState, 'ready' | 'rows' | 'error' | 'unreadable'>,
): readonly LinkedActionTableLine[] {
  const error = state.error === null ? [] : [{ kind: 'actionError' as const, message: state.error }]
  if (!state.ready) return [{ kind: 'actionSection' }, { kind: 'actionPending' }, ...error]
  if (state.unreadable) return [{ kind: 'actionSection' }, { kind: 'actionUnreadable' }, ...error]
  if (state.rows.length === 0) {
    return [{ kind: 'actionSection' }, { kind: 'actionEmpty' }, ...error]
  }
  return [
    { kind: 'actionSection' },
    ...state.rows.map((entry) => ({ kind: 'actionEntry' as const, entry })),
    ...error,
  ]
}

export function isLinkedActionLine(line: { readonly kind: string }): line is LinkedActionTableLine {
  return (
    line.kind === 'actionSection' ||
    line.kind === 'actionPending' ||
    line.kind === 'actionEmpty' ||
    line.kind === 'actionUnreadable' ||
    line.kind === 'actionError' ||
    line.kind === 'actionEntry'
  )
}

/** The same actions in the same order: the order is what the Viewer draws, so a reorder is a change. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => b[index] === id)
}

/** `enabled` false: the device gets no linked-actions section, so nothing is read for it. */
export function useLinkedActions(device: DeviceInfo, enabled = true): LinkedActionsState {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const actions = usePickableEntitiesList({ kinds: ['action'] }, { enabled })
  const links = useActionsGetLinks({ deviceId: device.id }, { enabled })
  const [picking, setPicking] = useState(false)
  const refresh = (): void => void queryClient.invalidateQueries({ queryKey: [['actions']] })
  const save = useActionsSetLinks({ onSuccess: refresh })
  const run = useActionsRun({ onSuccess: refresh })
  const unreadable = actions.data?.unreadable.includes('action') === true
  const entries: readonly LinkedAction[] = (actions.data?.entries ?? []).flatMap(
    (entry: PickableEntity) => (entry.kind === 'action' ? [entry] : []),
  )
  const storedIds: readonly string[] = links.data?.actionIds ?? []
  // The edited list, held until the tab's Save (planning#675); null = what the server holds.
  // It keeps the stamp the list was read at when the first edit was made: a refetch that brings
  // someone else's change is refused by the hub on Save, never overwritten (D1098).
  const [edit, setEdit] = useState<{
    readonly ids: readonly string[]
    readonly stamp: number
  } | null>(null)
  const pending: readonly string[] | null = edit === null ? null : edit.ids
  const setPending = (ids: readonly string[] | null): void => {
    if (ids === null) {
      setEdit(null)
      return
    }
    const readAt = links.data?.updatedAt
    if (readAt === undefined) return
    setEdit((prev) => ({ ids, stamp: prev === null ? readAt : prev.stamp }))
  }
  const linkedIds: readonly string[] = pending ?? storedIds
  const confirmRemove = useConfirmRemove()
  const rows = linkedIds.flatMap((id) => entries.filter((entry) => entry.actionId === id))
  // An unreadable list offers nothing to link: the picker would claim "nothing left".
  const available = unreadable ? [] : entries.filter((entry) => !linkedIds.includes(entry.actionId))
  // The picker lists everything that exists; what is linked already is drawn ticked and disabled.
  const pickable = unreadable ? [] : entries
  const ready = links.data !== undefined && actions.data !== undefined
  // An edit that lands back on the stored list is no edit: the draft is dropped.
  const write = (actionIds: readonly string[]): void =>
    setPending(sameIds(actionIds, storedIds) ? null : actionIds)
    const reorder = useReorderList({
    ids: rows.map((row) => row.actionId),
    labels: reorderLabelsOf(t),
    disabled: !ready || unreadable || save.isPending,
    onReorder: (order) => write([...reorderSubset(linkedIds, order)]),
  })
  const commit = async (): Promise<string | null> => {
    if (edit === null) return null
    try {
      await save.mutateAsync({
        deviceId: device.id,
        actionIds: [...edit.ids],
        expectedUpdatedAt: edit.stamp,
      })
      await links.refetch()
      setPending(null)
      return null
    } catch (err: unknown) {
      return err instanceof Error ? err.message : String(err)
    }
  }
  useDraftSection('linked-actions', {
    label: t('customize.linkedActions.title'),
    pendingCount: pending === null || sameIds(pending, storedIds) ? 0 : 1,
    save: commit,
    discard: () => setPending(null),
  })
  const openPicker = (): void => {
    setPicking(true)
  }
  const error = save.error === null || save.error === undefined ? null : save.error.message
  return {
    ready,
    rows,
    available,
    pickable,
    reorder,
    unreadable,
    error,
    saving: save.isPending,
    running: run.isPending,
    deviceName: device.name,
    openPicker,
    unlink: (id) => {
      const name = entries.find((entry) => entry.actionId === id)?.name ?? id
      void confirmRemove(name, false).then((ok) => {
        if (ok) write(linkedIds.filter((linked) => linked !== id))
      })
    },
    run: (id) => run.mutate({ actionId: id, deviceId: device.id }),
    dialog: (
      <>
        {reorder.liveRegion}
        <SourceSelectorActionsDialog
          open={picking}
          title={t('customize.linkedActions.pickTitle', { name: device.name })}
          entries={pickable}
          lockedIds={linkedIds}
          lockedNote={t('customize.linked.alreadyLinked')}
          busy={save.isPending}
          onConfirm={(ids) => {
            write([...linkedIds, ...ids.filter((id) => !linkedIds.includes(id))])
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      </>
    ),
  }
}

function SourceBadge({ entry }: { readonly entry: LinkedAction }): ReactNode {
  const { t } = useTranslation()
  return entry.source === 'addon' ? (
    <Badge variant="info">{entry.addonId ?? t('actions.source.addon', 'Addon')}</Badge>
  ) : (
    <Badge variant="primary">{t('actions.source.internal', 'Internal')}</Badge>
  )
}

function Muted({ children }: { readonly children: ReactNode }): ReactNode {
  return <span className="text-xs text-foreground-subtle">{children}</span>
}

export function LinkedActionItem({
  line,
  reorder,
}: {
  readonly line: LinkedActionTableLine
  /** The list to order by hand; null while the table is filtered. */
  readonly reorder?: ReorderList<string> | null
}): ReactNode {
  const { t } = useTranslation()
  switch (line.kind) {
    case 'actionSection':
      return (
        <span className="flex items-center gap-1 text-caption font-medium uppercase tracking-wide text-foreground-muted">
          {t('customize.table.section.actions')}
          <InfoHint side="top">{t('customize.linkedActions.hint')}</InfoHint>
        </span>
      )
    case 'actionPending':
      return <Muted>{t('customize.linkedActions.loading')}</Muted>
    case 'actionEmpty':
      return <Muted>{t('customize.linkedActions.none')}</Muted>
    case 'actionUnreadable':
      return (
        <span role="alert" className="text-xs text-warning">
          {t('customize.linkedActions.unreadable')}
        </span>
      )
    case 'actionError':
      return (
        <span role="alert" className="text-xs text-danger break-words">
          {line.message}
        </span>
      )
    case 'actionEntry':
      return (
        <span className="flex items-center gap-1">
          <LinkedRowHandle
            reorder={reorder}
            id={line.entry.actionId}
            name={line.entry.name}
            fixed={false}
          />
          <span className="text-xs text-foreground">{line.entry.name}</span>
        </span>
      )
  }
}

export function LinkedActionValue({ line }: { readonly line: LinkedActionTableLine }): ReactNode {
  const { t } = useTranslation()
  if (line.kind === 'actionEntry') {
    if (line.entry.source === 'addon') return <Muted>—</Muted>
    return (
      <span className="text-xs text-foreground">
        {t('customize.linkedActions.steps', { count: line.entry.stepCount })}
      </span>
    )
  }
  if (line.kind === 'actionPending') return <Muted>{t('customize.linkedActions.loading')}</Muted>
  return null
}

export function LinkedActionSource({ line }: { readonly line: LinkedActionTableLine }): ReactNode {
  if (line.kind !== 'actionEntry') return null
  return <SourceBadge entry={line.entry} />
}

export function LinkedActionButtons({
  line,
  state,
}: {
  readonly line: LinkedActionTableLine
  readonly state: LinkedActionsState
}): ReactNode {
  const { t } = useTranslation()
  if (line.kind !== 'actionEntry') return null
  const { entry } = line
  return (
    <span className="flex items-center justify-end gap-1">
      <IconButton
        icon={Play}
        variant="ghost"
        size="sm"
        aria-label={t('customize.linkedActions.run', { name: entry.name })}
        disabled={state.running}
        onClick={() => state.run(entry.actionId)}
      />
      <IconButton
        icon={X}
        variant="ghost"
        size="sm"
        aria-label={t('customize.linkedActions.unlink', { name: entry.name })}
        disabled={state.saving}
        onClick={() => state.unlink(entry.actionId)}
      />
    </span>
  )
}
