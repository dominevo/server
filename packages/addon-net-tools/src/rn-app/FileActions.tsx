/**
 * FileActions — the actions of one file as a sheet (the kit's `ActionSheet`): what the wide table's actions
 * column and a right click open. The phone's row carries the same list in its own menu.
 */
import React from 'react'
import { ActionSheet, type ActionSheetAction } from '@dominevo/viewer-kit'
import type { FileMenuEntry, FileMenuId } from './net-file-menu.js'
import { useNetT } from './use-net-t.js'

/** The kit has the sheet (host API 24); without it a wide window keeps the phone's rows and their menu. */
export const HAS_ACTION_SHEET = typeof ActionSheet === 'function'

/** The catalog key of an action's name. */
export const FILE_MENU_LABEL: Readonly<Record<FileMenuId, string>> = {
  open: 'net.file.open',
  share: 'net.file.share',
  edit: 'net.file.edit',
  info: 'net.file.info',
  download: 'net.file.download',
  copy: 'net.clip.copy',
  move: 'net.clip.move',
  copyOther: 'net.file.copyOther',
  moveOther: 'net.file.moveOther',
  rename: 'net.file.rename',
  remove: 'net.remove',
}
const FILE_MENU_HINT: Readonly<Record<FileMenuId, string>> = {
  open: 'net.file.hint.open',
  share: 'net.file.hint.share',
  edit: 'net.file.hint.edit',
  info: 'net.file.hint.info',
  download: 'net.file.hint.download',
  copy: 'net.file.hint.copy',
  move: 'net.file.hint.move',
  copyOther: 'net.file.hint.copyOther',
  moveOther: 'net.file.hint.moveOther',
  rename: 'net.file.hint.rename',
  remove: 'net.file.hint.remove',
}
/** The glyph of an action in a row menu. */
export const FILE_MENU_ICON: Readonly<Record<FileMenuId, string>> = {
  open: 'eye',
  share: 'share-2',
  // The pencil is already Rename.
  edit: 'square-pen',
  info: 'info',
  download: 'download',
  copy: 'copy',
  move: 'folder-input',
  copyOther: 'copy',
  moveOther: 'folder-input',
  rename: 'pencil',
  remove: 'trash',
}

export interface FileActionsProps {
  /** The file's name; `null` = closed. */
  readonly name: string | null
  readonly entries: readonly FileMenuEntry[]
  /** The machine of the other pane, named in the entries that send a row there. */
  readonly otherLabel?: string
  readonly onAction: (id: FileMenuId) => void
  readonly onClose: () => void
}

export function FileActions({
  name,
  entries,
  otherLabel,
  onAction,
  onClose,
}: FileActionsProps): React.JSX.Element | null {
  const t = useNetT()
  if (typeof ActionSheet !== 'function') return null
  const actions: readonly ActionSheetAction[] = entries.map((entry) => ({
    id: entry.id,
    label: t(FILE_MENU_LABEL[entry.id], { host: otherLabel ?? '' }),
    description: t(FILE_MENU_HINT[entry.id], { host: otherLabel ?? '' }),
    tone: entry.destructive ? 'danger' : 'neutral',
    onPress: () => {
      onClose()
      onAction(entry.id)
    },
  }))
  return (
    <ActionSheet
      visible={name !== null}
      title={name ?? ''}
      actions={actions}
      onClose={onClose}
      testID="net-file-actions"
    />
  )
}
