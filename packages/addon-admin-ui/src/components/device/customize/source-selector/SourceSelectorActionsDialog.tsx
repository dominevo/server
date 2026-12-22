/**
 * The dialog the Linked actions row opens: the actions that exist and are not
 * linked yet, as a draft the host confirms (D356 — nothing is linked on its own).
 * Grouped by where the action comes from; an addon's own actions read by the
 * addon id, the operator's by "Internal".
 */
import type { LinkedAction } from '../kinds/LinkedActionsCard'
import { AddManyDialog, type AddManyItem } from '@dominevo/ui-library'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface SourceSelectorActionsDialogProps {
  readonly open: boolean
  readonly title: string
  /** The actions on offer: every one that exists, the linked ones included. */
  readonly entries: readonly LinkedAction[]
  /** Actions already linked: drawn ticked and disabled, never returned. */
  readonly lockedIds?: readonly string[]
  /** Why those rows are locked ("Already linked"). */
  readonly lockedNote?: string
  readonly busy?: boolean
  readonly onConfirm: (ids: readonly string[]) => void
  readonly onClose: () => void
}

export function SourceSelectorActionsDialog({
  open,
  title,
  entries,
  lockedIds,
  lockedNote,
  busy = false,
  onConfirm,
  onClose,
}: SourceSelectorActionsDialogProps): ReactNode {
  const { t } = useTranslation()
  const items: readonly AddManyItem<string>[] = entries.map((entry) => ({
    id: entry.actionId,
    name: entry.name,
    group:
      entry.source === 'addon'
        ? (entry.addonId ?? t('actions.source.addon', 'Addon'))
        : t('actions.source.internal', 'Internal'),
  }))
  return (
    <AddManyDialog<string>
      open={open}
      title={title}
      items={items}
      {...(lockedIds !== undefined ? { lockedIds } : {})}
      {...(lockedNote !== undefined ? { lockedNote } : {})}
      listState="answered"
      emptyMessage={t('customize.linkedActions.nothingToLink')}
      note={t('customize.linkedActions.pickHint')}
      confirmLabel={(count) => t('customize.linkedActions.addN', { count })}
      busy={busy}
      onConfirm={onConfirm}
      onClose={onClose}
      testId="customize-action-picker"
    />
  )
}
