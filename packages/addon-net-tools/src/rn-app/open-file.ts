/**
 * open-file — the file a person opened from the list: how it is shown, what covers the Files area, what may be done
 * with it, and the one line above its text. Pure: `OpenFiles` holds the state, the screens draw it.
 */
import type { SavedFile } from './edit-wire.js'
import {
  canEditByName,
  fileKindOf,
  previewPlan,
  type NoPreview,
  type PreviewPlan,
} from './file-kind.js'
import { EDIT_MAX_BYTES } from './file-limits.js'
import type { FileRow } from './net-model.js'
import type { ShareFileAddress } from './net-transfer.js'
import type { ReadyText } from './text-reader.js'
import { canLoadEarlier, heldBytes, type TextWindow } from './text-window.js'

export interface OpenFile {
  readonly address: ShareFileAddress
  readonly name: string
  /** `null`: the listing did not say. */
  readonly size: number | null
  readonly modifiedAt: number | null
  readonly permissions: string | null
  readonly hostLabel: string
  readonly shareLabel: string
  /** The share is marked read only. */
  readonly readOnly: boolean
}

export type FileView =
  /** The size decides, and the listing did not say it. */
  | { readonly view: 'asking' }
  | PreviewPlan
  | { readonly view: 'failed'; readonly reason: string | null; readonly detail: string | null }

export interface OpenState {
  readonly file: OpenFile
  readonly view: FileView
  /** `null`: it is only looked at. Else where the editor goes back to. */
  readonly editing: 'list' | 'view' | null
}

export function viewOf(file: OpenFile): FileView {
  const kind = fileKindOf(file.name)
  if (file.size === null && (kind === 'image' || kind === 'pdf')) return { view: 'asking' }
  return previewPlan(file.name, file.size ?? 0)
}

const MEDIA_VIEWS: ReadonlySet<FileView['view']> = new Set(['image', 'video', 'audio'])

/** A picture, video or sound: it opens in its own window over the list. */
export function isMediaOpen(state: OpenState | null): boolean {
  return state !== null && state.editing === null && MEDIA_VIEWS.has(state.view.view)
}

/** The file takes the place of the list. */
export function coversArea(state: OpenState | null): boolean {
  return state !== null && !isMediaOpen(state)
}

export const placeOf = (file: OpenFile): string => `${file.hostLabel} · ${file.shareLabel}`

export function canEditFile(file: OpenFile): boolean {
  return !file.readOnly && canEditByName(file.name, file.size)
}

/** The same, for a file on the screen whose name said nothing and whose text is known by now. */
export function canEditText(file: OpenFile, text: ReadyText): boolean {
  return !file.readOnly && text.utf8 === true
}

/** Follow is offered for a log, and for a text too long to be a settings file; it starts on only for a log. */
export function followRule(
  plan: PreviewPlan,
  size: number | null,
): { readonly offered: boolean; readonly on: boolean } {
  const on = plan.view === 'text' && plan.follow
  return { offered: on || size === null || size > EDIT_MAX_BYTES, on }
}

/** What the machine holds after a save, as the open file. */
export function savedAs(file: OpenFile, saved: SavedFile): OpenFile {
  return {
    ...file,
    address: { ...file.address, path: saved.path },
    name: saved.name,
    size: saved.size,
    modifiedAt: saved.modifiedAt,
  }
}

const MB = 1024 * 1024

/** Which part of a long text is held, or `null` when it starts at the file's first line. */
export function heldPart(
  window: TextWindow,
): { readonly megabytes: number; readonly size: number; readonly full: boolean } | null {
  if (window.from === 0) return null
  return {
    megabytes: Math.max(1, Math.round(heldBytes(window) / MB)),
    size: window.size,
    // Earlier lines exist and there is no room for them.
    full: !canLoadEarlier(window),
  }
}

export interface TextNote {
  readonly icon: 'info' | 'lock'
  readonly keys: readonly string[]
}

/** What the person should know about the text on the screen, the most urgent first. */
export function textNote(
  file: OpenFile,
  text: Pick<ReadyText, 'utf8' | 'restarted' | 'stalled'>,
  markup: boolean,
): TextNote | null {
  const keys = [
    text.stalled ? 'net.text.note.stalled' : null,
    text.restarted ? 'net.text.note.restarted' : null,
    markup ? 'net.text.note.markup' : null,
    file.readOnly ? 'net.text.note.readOnly' : null,
    text.utf8 === false && !file.readOnly ? 'net.text.note.notUtf8' : null,
  ].filter((key): key is string => key !== null)
  if (keys.length === 0) return null
  return { icon: keys[0] === 'net.text.note.readOnly' ? 'lock' : 'info', keys }
}

/** The open file as a row of its folder, for the information page. */
export function rowOf(file: OpenFile): FileRow {
  const { name, size, modifiedAt, permissions } = file
  return { key: name, name, kind: 'file', size, modifiedAt, permissions, isFolder: false }
}

export interface NoPreviewWords {
  readonly icon: string
  readonly titleKey: string
  readonly bodyKey: string
}

const NO_PREVIEW_BODY: Readonly<Record<Exclude<NoPreview['why'], 'too-large'>, string>> = {
  archive: 'net.none.archive',
  document: 'net.none.document',
  program: 'net.none.program',
  binary: 'net.none.binary',
  format: 'net.none.format',
  'no-parts': 'net.none.noParts',
}

/** What the page says when there is nothing to show. */
export function noPreviewWords(none: NoPreview): NoPreviewWords {
  if (none.why !== 'too-large')
    return { icon: 'file-x', titleKey: 'net.none.title', bodyKey: NO_PREVIEW_BODY[none.why] }
  return none.what === 'pdf'
    ? { icon: 'file-text', titleKey: 'net.none.largePdf', bodyKey: 'net.none.largePdfBody' }
    : { icon: 'file-x', titleKey: 'net.none.largeImage', bodyKey: 'net.none.largeImageBody' }
}
