/**
 * upload-runner — sends the files of the upload queue (`net-uploads`), one at a time, outside any view. The
 * app holds one runner for its whole life, so changing section, opening the settings or resizing the window
 * does not stop a file on the wire. Every picked file is handed back to the platform when its row leaves the
 * queue. Nothing here is React: the provider (`NetUploads`) shows what the runner reports.
 */
import type { KitFileUpload, KitUploadRequest } from '@dominevo/viewer-kit'
import {
  handlesLeft,
  nextUpload,
  reduceUploads,
  uploadOutcome,
  uploadsBusy,
  uploadsOf,
  type UploadEvent,
  type UploadItem,
  type UploadOutcome,
} from './net-uploads.js'

export type UploadKit = Pick<KitFileUpload, 'uploadFile' | 'release'>

export interface UploadRunnerDeps {
  readonly kit: UploadKit
  /** Where one file goes, with the caller's sign-in. Asked when the file starts, never before. */
  readonly request: (item: UploadItem) => KitUploadRequest
  readonly onItems: (items: readonly UploadItem[]) => void
  /** A file arrived on its machine. */
  readonly onArrived: (item: UploadItem) => void
}

export interface UploadRunner {
  readonly dispatch: (event: UploadEvent) => void
  readonly cancel: (id: string) => void
  /** How many files of one machine are still waiting or on the wire. */
  readonly unfinished: (hostId: string) => number
  /** The machine is closed or gone: its files stop and leave the queue. Answers how many had not finished. */
  readonly forgetHost: (hostId: string) => number
  /** The app is going away: everything stops and every picked file is handed back. Answers how many had not finished. */
  readonly stop: () => number
}

const unfinishedIn = (items: readonly UploadItem[]): number =>
  items.filter((item) => uploadsBusy([item])).length

export function createUploadRunner(deps: UploadRunnerDeps): UploadRunner {
  let items: readonly UploadItem[] = []
  const aborts = new Map<string, AbortController>()

  const release = (handles: readonly string[]): void => {
    for (const handle of handles) void deps.kit.release(handle)
  }

  const apply = (event: UploadEvent): void => {
    const before = items
    items = reduceUploads(before, event)
    release(handlesLeft(before, items))
    deps.onItems(items)
    pump()
  }

  const settle = (id: string, outcome: UploadOutcome): void => {
    aborts.delete(id)
    const item = items.find((x) => x.id === id)
    apply({ kind: 'settle', id, outcome })
    if (item !== undefined && outcome.state === 'done') deps.onArrived(item)
  }

  function pump(): void {
    const next = nextUpload(items)
    if (next === null) return
    const controller = new AbortController()
    aborts.set(next.id, controller)
    apply({ kind: 'start', id: next.id })
    void deps.kit
      .uploadFile(next.handle, deps.request(next), {
        signal: controller.signal,
        onProgress: (p) => apply({ kind: 'progress', id: next.id, sent: p.sent, total: p.total }),
      })
      .then(
        (result) => settle(next.id, uploadOutcome(result)),
        () => settle(next.id, { state: 'failed', reason: 'network' }),
      )
  }

  const abort = (id: string): boolean => {
    const controller = aborts.get(id)
    if (controller === undefined) return false
    aborts.delete(id)
    controller.abort()
    return true
  }

  return {
    dispatch: apply,
    cancel: (id) => {
      abort(id)
      apply({ kind: 'settle', id, outcome: { state: 'cancelled', reason: null } })
    },
    unfinished: (hostId) => unfinishedIn(uploadsOf(items, hostId)),
    forgetHost: (hostId) => {
      const own = uploadsOf(items, hostId)
      for (const item of own) abort(item.id)
      apply({ kind: 'forget', hostId })
      return unfinishedIn(own)
    },
    stop: () => {
      const left = unfinishedIn(items)
      for (const id of [...aborts.keys()]) abort(id)
      release(handlesLeft(items, []))
      // An empty queue: the answer of an aborted file finds no row, so nothing is reported for it.
      items = []
      return left
    },
  }
}
