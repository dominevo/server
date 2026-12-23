/**
 * useShareUploads — runs the upload queue of one Files view (`net-uploads`) through the kit's file upload:
 * pick several files (or take the ones dropped on the list), send them one at a time with progress, and
 * keep each refusal on its own row. `null` when the viewer has no file upload.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  useAuthHeaders,
  useHubUrl,
  useKitFileUpload,
  type KitFileUpload,
  type KitPickedFile,
} from '@dominevo/viewer-kit'
import {
  nextUpload,
  reduceUploads,
  uploadOutcome,
  type UploadEvent,
  type UploadItem,
  type UploadOutcome,
  type UploadTarget,
  uploadPlanePath,
} from './net-uploads.js'

export interface ShareUploads {
  readonly items: readonly UploadItem[]
  /** Opens the picker (several files) and queues what was chosen into `dir`. */
  readonly pick: (target: UploadTarget, dir: string) => void
  /** Queues files the kit already registered (a drop on the list). */
  readonly add: (target: UploadTarget, dir: string, files: readonly KitPickedFile[]) => void
  readonly cancel: (id: string) => void
  readonly retry: (id: string) => void
  /** The person said to replace the file of that name on the machine. */
  readonly replace: (id: string) => void
  readonly dismiss: (id: string) => void
  readonly clear: () => void
}

const useNoUpload = (): KitFileUpload | null => null
/** The kit export exists or not for the whole life of the bundle, so the hook order never changes. */
const useUpload: () => KitFileUpload | null =
  typeof useKitFileUpload === 'function' ? useKitFileUpload : useNoUpload

/** Whether this viewer can upload at all. */
export const CAN_UPLOAD = typeof useKitFileUpload === 'function'

export function useShareUploads(onUploaded: () => void): ShareUploads | null {
  const kit = useUpload()
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const [items, setItems] = useState<readonly UploadItem[]>([])
  const aborts = useRef(new Map<string, AbortController>())
  const dispatch = useCallback(
    (event: UploadEvent): void => setItems((current) => reduceUploads(current, event)),
    [],
  )
  const uploaded = useRef(onUploaded)
  uploaded.current = onUploaded

  const next = nextUpload(items)
  useEffect(() => {
    if (kit === null || next === null) return
    const controller = new AbortController()
    aborts.current.set(next.id, controller)
    dispatch({ kind: 'start', id: next.id })
    const url = hubUrl(uploadPlanePath(next))
    const auth = headers(url)
    const settle = (outcome: UploadOutcome): void => {
      aborts.current.delete(next.id)
      dispatch({ kind: 'settle', id: next.id, outcome })
      if (outcome.state !== 'done') return
      void kit.release(next.handle)
      uploaded.current()
    }
    void kit
      .uploadFile(
        next.handle,
        { url, method: 'PUT', ...(auth === undefined ? {} : { headers: auth }) },
        {
          signal: controller.signal,
          onProgress: (p) =>
            dispatch({ kind: 'progress', id: next.id, sent: p.sent, total: p.total }),
        },
      )
      .then(
        (result) => settle(uploadOutcome(result)),
        () => settle({ state: 'failed', reason: 'network' }),
      )
    // `next` is identified by its id: a progress tick makes a new object for the same upload.
  }, [kit, next?.id])

  // The view is going away: stop what is on the wire.
  useEffect(() => {
    const live = aborts.current
    return () => {
      for (const controller of live.values()) controller.abort()
    }
  }, [])

  return useMemo((): ShareUploads | null => {
    if (kit === null) return null
    const add: ShareUploads['add'] = (target, dir, files) =>
      dispatch({ kind: 'add', target, dir, files })
    return {
      items,
      add,
      pick: (target, dir) => {
        // A picker the person closed, or one the platform refused to open, picks nothing.
        void kit.pickFiles({ multiple: true }).then(
          (files) => add(target, dir, files),
          () => undefined,
        )
      },
      cancel: (id) => {
        const controller = aborts.current.get(id)
        if (controller === undefined)
          dispatch({ kind: 'settle', id, outcome: { state: 'cancelled', reason: null } })
        else controller.abort()
      },
      retry: (id) => dispatch({ kind: 'retry', id }),
      replace: (id) => dispatch({ kind: 'replace', id }),
      dismiss: (id) => dispatch({ kind: 'dismiss', id }),
      clear: () => dispatch({ kind: 'clear' }),
    }
  }, [kit, items, dispatch])
}
