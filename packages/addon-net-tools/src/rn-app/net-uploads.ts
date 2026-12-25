/**
 * net-uploads — the queue of files a person is sending to one share, pure. Files go one at a time, in the
 * order picked; each keeps its own progress and its own refusal, so one name that already exists does not
 * stop the others, and that one is replaced only after the person says so. A file that arrived leaves the queue
 * (the folder listing shows it), unless somebody lost access to it: then its row stays and says who. What stays
 * besides is what still moves and what failed. The bytes themselves travel through the kit's upload (`useKitFileUpload`), never a cap.
 */
import type { KitUploadResult } from '@dominevo/viewer-kit'
import { z } from 'zod'
import { LostAccessSchema, type LostAccess } from './edit-wire.js'
import { isEntryName, joinPath, parentOf, refusalKey } from './net-model.js'
import { planePath, reasonOfBody, type ShareFileAddress } from './net-transfer.js'

/** `noted`: it arrived, and there is something to say about it. */
export type UploadState = 'queued' | 'sending' | 'failed' | 'noted'
/** Why a machine that lets this account write still refused to replace the file. */
export type UploadCause = 'owner-not-kept' | 'mode-not-kept'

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
  readonly cause: UploadCause | null
  /** Who could read the replaced file and cannot read this one. */
  readonly lostAccess: LostAccess | null
  /** Which free name of a copy it is being sent under; 0 = its own name. */
  readonly copy: number
}

export interface UploadOutcome {
  readonly state: 'done' | 'failed' | 'cancelled'
  readonly reason: string | null
  readonly cause?: UploadCause | null
  readonly lostAccess?: LostAccess | null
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
  /** The machine will not replace the file: send it beside it, under a free name. */
  | { readonly kind: 'copy'; readonly id: string }
  | { readonly kind: 'dismiss'; readonly id: string }
  /** Drop every file of one machine that is over. */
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
    cause: null,
    lostAccess: null,
    copy: 0,
  }
}

/** Free names tried for a copy. */
const COPY_TRIES = 5

/** `app (copy).conf`, `app (copy 2).conf`: the names the machine side gives to a copy of an edited file. */
export function copyName(name: string, n: number): string {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''
  return `${stem} (copy${n === 1 ? '' : ` ${String(n)}`})${extension}`
}

function asCopy(item: UploadItem, n: number): UploadItem {
  const path = joinPath(parentOf(item.address.path), copyName(item.name, n))
  return {
    ...item,
    address: { ...item.address, path },
    state: 'queued',
    sent: 0,
    reason: null,
    cause: null,
    replace: false,
    copy: n,
  }
}

function settled(item: UploadItem, outcome: UploadOutcome): UploadItem | null {
  if (outcome.state === 'done' && outcome.lostAccess !== undefined && outcome.lostAccess !== null)
    return { ...item, state: 'noted', lostAccess: outcome.lostAccess }
  // Arrived or cancelled: nothing left to say about it.
  if (outcome.state !== 'failed') return null
  if (item.copy > 0 && item.copy < COPY_TRIES && outcome.reason === 'exists')
    return asCopy(item, item.copy + 1)
  return {
    ...item,
    state: 'failed',
    cause: outcome.cause ?? null,
    // The person already said "replace it": a hub that still answers "the name is taken" is one
    // that does not know how, and the row says that instead of asking the same question again.
    reason: item.replace && outcome.reason === 'exists' ? REPLACE_REFUSED : outcome.reason,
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
      return items.flatMap((item) => {
        if (item.id !== event.id) return [item]
        const after = settled(item, event.outcome)
        return after === null ? [] : [after]
      })
    case 'retry':
      return patch(items, event.id, (item) => ({
        ...item,
        state: 'queued',
        sent: 0,
        reason: null,
        cause: null,
      }))
    case 'copy':
      return patch(items, event.id, (item) => (canCopy(item) ? asCopy(item, 1) : item))
    case 'replace':
      return patch(items, event.id, (item) =>
        canReplace(item)
          ? { ...item, state: 'queued', sent: 0, reason: null, replace: true }
          : item,
      )
    case 'dismiss':
      return items.filter((item) => item.id !== event.id)
    case 'clear':
      return items.filter((item) => uploadsBusy([item]) || item.address.hostId !== event.hostId)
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
  // A row that only says something about a file that arrived needs its bytes no more.
  const held = (items: readonly UploadItem[]): readonly string[] =>
    items.filter((item) => item.state !== 'noted').map((item) => item.handle)
  const kept = new Set(held(after))
  return [...new Set(held(before))].filter((handle) => !kept.has(handle))
}

/** The name is taken on the machine: the one failure the person can answer with "replace it". */
export function canReplace(item: UploadItem): boolean {
  return item.state === 'failed' && item.reason === 'exists' && item.copy === 0
}

/** The machine refused to replace it because the owner or the permissions would change: a copy beside it can work. */
export function canCopy(item: UploadItem): boolean {
  return item.state === 'failed' && item.cause !== null
}

/** The name the file is being sent under. */
export function uploadName(item: UploadItem): string {
  return item.copy === 0 ? item.name : copyName(item.name, item.copy)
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

const AnswerSchema = z.object({
  lostAccess: LostAccessSchema,
  cause: z.enum(['owner-not-kept', 'mode-not-kept']).nullable().catch(null),
})

/** What the plane said besides the outcome; an older hub says nothing. */
function answerOf(body: string): z.infer<typeof AnswerSchema> {
  try {
    const parsed = AnswerSchema.safeParse(JSON.parse(body))
    if (parsed.success) return parsed.data
  } catch {
    // No body, or not JSON: there is nothing more to say.
  }
  return { lostAccess: null, cause: null }
}

function failedWith(reason: string, cause: UploadCause | null): UploadOutcome {
  return { state: 'failed', reason, ...(cause === null ? {} : { cause }) }
}

export function uploadOutcome(result: KitUploadResult): UploadOutcome {
  if (result.ok) {
    const { lostAccess } = answerOf(result.body)
    return { state: 'done', reason: null, ...(lostAccess === null ? {} : { lostAccess }) }
  }
  switch (result.failure) {
    case 'cancelled':
      return { state: 'cancelled', reason: null }
    case 'network':
      return { state: 'failed', reason: 'network' }
    case 'unknown-handle':
      return { state: 'failed', reason: 'file-gone' }
    case 'http':
      return failedWith(reasonOfBody(result.status ?? 0, result.body), answerOf(result.body).cause)
  }
}

const UPLOAD_KEYS: Readonly<Record<string, string>> = {
  network: 'net.upload.network',
  'bad-name': 'net.upload.badName',
  'file-gone': 'net.upload.fileGone',
  [REPLACE_REFUSED]: 'net.upload.replaceRefused',
}

const CAUSE_KEYS: Readonly<Record<UploadCause, string>> = {
  'owner-not-kept': 'net.upload.ownerNotKept',
  'mode-not-kept': 'net.upload.modeNotKept',
}
export const uploadCauseKey = (cause: UploadCause): string => CAUSE_KEYS[cause]

/** The catalog key of the sentence a failed upload shows. */
export function uploadReasonKey(reason: string): string {
  return UPLOAD_KEYS[reason] ?? refusalKey(reason)
}
