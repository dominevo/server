/**
 * net-file-menu — which actions one file row offers. One list for the phone row's menu, the wide table's
 * actions column and the right-click menu, so no width loses an action the others have.
 */
export type FileMenuId =
  | 'open'
  | 'share'
  | 'edit'
  | 'info'
  | 'download'
  | 'copy'
  | 'move'
  | 'copyOther'
  | 'moveOther'
  | 'rename'
  | 'remove'

export interface FileMenuEntry {
  readonly id: FileMenuId
  readonly destructive: boolean
}

export interface FileMenuInput {
  readonly isFolder: boolean
  /** This viewer can show a file. */
  readonly canOpen?: boolean
  /** This device has a share panel for this file. */
  readonly canShare?: boolean
  /** A text within the edit limit on a share that can be written. */
  readonly canEdit?: boolean
  readonly canDownload: boolean
  readonly canWrite: boolean
  /** Host-to-host copy and move need the app's clipboard and a listed folder. */
  readonly clipboard: boolean
  /** A second pane shows a folder of another machine: a row can be sent there in one step. */
  readonly otherPane?: boolean
}

const entry = (id: FileMenuId): FileMenuEntry => ({ id, destructive: id === 'remove' })

/** The row's actions in the order every menu shows them; delete is always last. */
export function fileMenu(input: FileMenuInput): readonly FileMenuEntry[] {
  const file = !input.isFolder
  const ids: readonly (FileMenuId | null)[] = [
    file && input.canOpen === true ? 'open' : null,
    file && input.canShare === true ? 'share' : null,
    file && input.canEdit === true ? 'edit' : null,
    'info',
    input.canDownload && file ? 'download' : null,
    input.clipboard ? 'copy' : null,
    input.clipboard && input.canWrite ? 'move' : null,
    input.otherPane === true ? 'copyOther' : null,
    input.otherPane === true && input.canWrite ? 'moveOther' : null,
    input.canWrite ? 'rename' : null,
    input.canWrite ? 'remove' : null,
  ]
  return ids.filter((id): id is FileMenuId => id !== null).map(entry)
}

/** How the file list is drawn: the kit's choice by width, or rows at every width. */
export type FileListMode = 'auto' | 'rows'

/**
 * A wide window shows the files as a table, whose row actions open in the kit's action sheet. A viewer that
 * has no action sheet keeps the phone's rows at every width: their menu is then the only one there is, and
 * a table without it would leave a file with nothing to do.
 */
export function fileListMode(wide: boolean, hasActionSheet: boolean): FileListMode {
  return wide && !hasActionSheet ? 'rows' : 'auto'
}
