/**
 * net-uploads — the queue of files a person is sending to one share, pure. Files go one at a time, in the
 * order picked; each keeps its own progress and its own refusal, so one name that already exists does not
 * stop the others, and that one is replaced only after the person says so. A file that arrived leaves the queue (the folder listing shows it); what stays is what
 * still moves and what failed. The bytes themselves travel through the kit's upload (`useKitFileUpload`), never a cap.
 */
import type { KitUploadResult } from '@dominevo/viewer-kit'
import { isEntryName, joinPath, refusalKey } from './net-model.js'
import { planePath, reasonOfBody, type ShareFileAddress } from './net-transfer.js'

export type UploadState = 'queued' | 'sending' | 'failed'

export interface UploadItem {
  readonly id: string
  readonly name: string
  /** The kit's handle of the picked file. */
  readonly handle: string
  readonly size: number | null
  readonly address: ShareFileAddress
  readonly state: UploadState
  readonly sent: number
  /** 0 while the platform has not said. */
  readonly total: number
  /** Why it failed: a refusal of the plane, or `network` / `bad-name` / `file-gone` / `replace-refused`. */
  readonly reason: string | null
  /** The person said to replace the file of this name that is already there. */
  readonly replace: boolean
}

export interface UploadOutcome {
  readonly state: 'done' | 'failed' | 'cancelled'
  readonly reason: string | null
}

export interface PickedUpload {
  readonly name: string
  readonly handle: string
  readonly size: number | null
}

export interface UploadTarget {
  readonly hostId: string
  readonly shareId: string
}

export type UploadEvent =
  | {
      readonly kind: 'add'
      readonly target: UploadTarget
      readonly dir: string
      readonly files: readonly PickedUpload[]
    }
  | { readonly kind: 'start'; readonly id: string }
  | {
      readonly kind: 'progress'
      readonly id: string
      readonly sent: number
      readonly total: number
    }
  | { readonly kind: 'settle'; readonly id: string; readonly outcome: UploadOutcome }
  | { readonly kind: 'retry'; readonly id: string }
  /** The person's answer to a name that is taken: send it again, over the file that is there. */
  | { readonly kind: 'replace'; readonly id: string }
  | { readonly kind: 'dismiss'; readonly id: string }
  /** Drop every failed file of one machine. */
  | { readonly kind: 'clear'; readonly hostId: string }
  /** The machine is closed or gone: none of its files stays, whatever its state. */
  | { readonly kind: 'forget'; readonly hostId: string }

/** A replace the hub answered with "the name is taken" again: it did not replace, and asking again changes nothing. */
export const REPLACE_REFUSED = 'replace-refused'

function patch(
  items: readonly UploadItem[],
  id: string,
  change: (item: UploadItem) => UploadItem,
): readonly UploadItem[] {
  return items.map((item) => (item.id === id ? change(item) : item))
}

function queued(
  target: UploadTarget,
  dir: string,
  file: PickedUpload,
  taken: readonly UploadItem[],
): UploadItem {
  const valid = isEntryName(file.name)
  return {
    // The handle is unique per pick; the count keeps two picks of one file apart.
    id: `${file.handle}#${String(taken.length)}`,
    name: file.name,
    handle: file.handle,
    size: file.size,
    address: { ...target, path: joinPath(dir, file.name) },
    state: valid ? 'queued' : 'failed',
    sent: 0,
    total: file.size ?? 0,
    reason: valid ? null : 'bad-name',
    replace: false,
  }
}

export function reduceUploads(
  items: readonly UploadItem[],
  event: UploadEvent,
): readonly UploadItem[] {
  switch (event.kind) {
    case 'add':
      return event.files.reduce<readonly UploadItem[]>(
        (all, file) => [...all, queued(event.target, event.dir, file, all)],
        items,
      )
    case 'start':
      return patch(items, event.id, (item) => ({ ...item, state: 'sending', sent: 0 }))
    case 'progress':
      return patch(items, event.id, (item) =>
        item.state === 'sending' ? { ...item, sent: event.sent, total: event.total } : item,
      )
    case 'settle':
      // Arrived or cancelled: nothing left to say about it. A failure stays, with its reason.
      return event.outcome.state === 'failed'
        ? patch(items, event.id, (item) => ({
            ...item,
            state: 'failed',
            // The person already said "replace it": a hub that still answers "the name is taken" is one
            // that does not know how, and the row says that instead of asking the same question again.
            reason:
              item.replace && event.outcome.reason === 'exists'
                ? REPLACE_REFUSED
                : event.outcome.reason,
          }))
        : items.filter((item) => item.id !== event.id)
    case 'retry':
      return patch(items, event.id, (item) => ({ ...item, state: 'queued', sent: 0, reason: null }))
    case 'replace':
      return patch(items, event.id, (item) =>
        canReplace(item)
          ? { ...item, state: 'queued', sent: 0, reason: null, replace: true }
          : item,
      )
    case 'dismiss':
      return items.filter((item) => item.id !== event.id)
    case 'clear':
      return items.filter(
        (item) => item.state !== 'failed' || item.address.hostId !== event.hostId,
      )
    case 'forget':
      return items.filter((item) => item.address.hostId !== event.hostId)
  }
}

/** The files of one machine, in queue order. */
export function uploadsOf(items: readonly UploadItem[], hostId: string): readonly UploadItem[] {
  return items.filter((item) => item.address.hostId === hostId)
}

/**
 * The picked files no row holds any more after a step of the queue: arrived, cancelled, dismissed, cleared or
 * forgotten. Each is handed back to the platform, which on a phone deletes its cached copy.
 */
export function handlesLeft(
  before: readonly UploadItem[],
  after: readonly UploadItem[],
): readonly string[] {
  const kept = new Set(after.map((item) => item.handle))
  return [...new Set(before.map((item) => item.handle))].filter((handle) => !kept.has(handle))
}

/** The name is taken on the machine: the one failure the person can answer with "replace it". */
export function canReplace(item: UploadItem): boolean {
  return item.state === 'failed' && item.reason === 'exists'
}

/** Where the file's bytes go. A NEW file unless the person said to replace the one that is there. */
export function uploadPlanePath(item: UploadItem): string {
  const path = planePath('upload', item.address)
  return item.replace ? `${path}&replace=1` : path
}

/** The file to send now: the first one waiting, and only while none is on the wire. */
export function nextUpload(items: readonly UploadItem[]): UploadItem | null {
  if (items.some((item) => item.state === 'sending')) return null
  return items.find((item) => item.state === 'queued') ?? null
}

/** Something is still waiting or on the wire. */
export function uploadsBusy(items: readonly UploadItem[]): boolean {
  return items.some((item) => item.state === 'queued' || item.state === 'sending')
}

/** 0..1, or `null` when the total is not known (a bar then sweeps instead of filling). */
export function uploadFraction(item: UploadItem): number | null {
  if (item.total <= 0) return null
  return Math.min(1, item.sent / item.total)
}

export function uploadOutcome(result: KitUploadResult): UploadOutcome {
  if (result.ok) return { state: 'done', reason: null }
  switch (result.failure) {
    case 'cancelled':
      return { state: 'cancelled', reason: null }
    case 'network':
      return { state: 'failed', reason: 'network' }
    case 'unknown-handle':
      return { state: 'failed', reason: 'file-gone' }
    case 'http':
      return { state: 'failed', reason: reasonOfBody(result.status ?? 0, result.body) }
  }
}

const UPLOAD_KEYS: Readonly<Record<string, string>> = {
  network: 'net.upload.network',
  'bad-name': 'net.upload.badName',
  'file-gone': 'net.upload.fileGone',
  [REPLACE_REFUSED]: 'net.upload.replaceRefused',
}

/** The catalog key of the sentence a failed upload shows. */
export function uploadReasonKey(reason: string): string {
  return UPLOAD_KEYS[reason] ?? refusalKey(reason)
}
