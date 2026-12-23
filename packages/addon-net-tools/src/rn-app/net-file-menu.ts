/**
 * net-file-menu — which actions one file row offers. One list for the phone row's menu, the wide table's
 * actions column and the right-click menu, so no width loses an action the others have.
 */
export type FileMenuId =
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
  const ids: readonly (FileMenuId | null)[] = [
    'info',
    input.canDownload && !input.isFolder ? 'download' : null,
    input.clipboard ? 'copy' : null,
    input.clipboard && input.canWrite ? 'move' : null,
    input.otherPane === true ? 'copyOther' : null,
    input.otherPane === true && input.canWrite ? 'moveOther' : null,
    input.canWrite ? 'rename' : null,
    input.canWrite ? 'remove' : null,
  ]
  return ids.filter((id): id is FileMenuId => id !== null).map(entry)
}
