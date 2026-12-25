/**
 * NetUploads — the files being sent, held for the app's whole life. One queue (`upload-runner`) sits above
 * every view, so a file on the wire survives a change of section, the settings, the phone bar and a window
 * that crosses the wide breakpoint. A Files view shows the rows of its own machine. What is cut short is
 * always said: closing a machine asks first, and files the app left unfinished are named at the next start.
 * Without a provider, or on a viewer with no file upload, `useHostUploads()` is `null` and nothing uploads.
 */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  logger,
  useAuthHeaders,
  useHubUrl,
  useKitFileUpload,
  useKitStorage,
  useNotice,
  type KitFileUpload,
  type KitPickedFile,
} from '@dominevo/viewer-kit'
import { uploadPlanePath, uploadsOf, type UploadItem, type UploadTarget } from './net-uploads.js'
import { createUploadRunner, type UploadRunner } from './upload-runner.js'
import { useNetT } from './use-net-t.js'

/** What one Files view does with the uploads of its machine. */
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
  /** The machine did not let it be replaced: send it beside the old one, under a free name. */
  readonly copy: (id: string) => void
  readonly dismiss: (id: string) => void
  readonly clear: () => void
}

type ArrivedListener = (item: UploadItem) => void

interface NetUploadsValue {
  readonly items: readonly UploadItem[]
  readonly runner: UploadRunner
  readonly pick: ShareUploads['pick']
  readonly listen: (listener: ArrivedListener) => () => void
}

/** The uploads of a machine as the shell needs them: to ask before closing it, and to stop them. */
export interface HostUploadsControl {
  readonly unfinished: (hostId: string) => number
  readonly forgetHost: (hostId: string) => number
}

const useNoUpload = (): KitFileUpload | null => null
/** The kit export exists or not for the whole life of the bundle, so the hook order never changes. */
const useUpload: () => KitFileUpload | null =
  typeof useKitFileUpload === 'function' ? useKitFileUpload : useNoUpload

/** Whether this viewer can upload at all. */
export const CAN_UPLOAD = typeof useKitFileUpload === 'function'

/** On the device: how many files the app left unfinished when it was closed. */
const INTERRUPTED_KEY = 'uploads-interrupted'
const LOG_SCOPE = 'net-tools.uploads'

const NetUploadsContext = createContext<NetUploadsValue | null>(null)

export function NetUploadsProvider({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  const t = useNetT()
  const kit = useUpload()
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const notice = useNotice()
  const kv = useKitStorage('net-tools')
  const [items, setItems] = useState<readonly UploadItem[]>([])
  const listeners = useRef(new Set<ArrivedListener>())
  // The runner outlives every render: it reads the kit, the hub address and the store as they are when it needs them.
  const live = useRef({ kit, hubUrl, headers, kv })
  live.current = { kit, hubUrl, headers, kv }
  const available = kit !== null

  const runner = useMemo((): UploadRunner | null => {
    if (!available) return null
    return createUploadRunner({
      kit: {
        uploadFile: (handle, request, options) => {
          const now = live.current.kit
          return now === null
            ? Promise.resolve({ ok: false, failure: 'network', status: null, body: '' })
            : now.uploadFile(handle, request, options)
        },
        release: (handle) => live.current.kit?.release(handle) ?? Promise.resolve(),
      },
      request: (item) => {
        const url = live.current.hubUrl(uploadPlanePath(item))
        const auth = live.current.headers(url)
        return { url, method: 'PUT', ...(auth === undefined ? {} : { headers: auth }) }
      },
      onItems: setItems,
      onArrived: (item) => {
        for (const listener of listeners.current) listener(item)
      },
    })
  }, [available])

  // The app is closing: what is on the wire stops. It is written down, so the next start can say it.
  useEffect(() => {
    if (runner === null) return
    return () => {
      const left = runner.stop()
      if (left === 0) return
      logger.warn(LOG_SCOPE, 'the app closed with uploads unfinished', { count: left })
      live.current.kv.setItem(INTERRUPTED_KEY, String(left)).catch((err: unknown) => {
        logger.warn(LOG_SCOPE, 'the unfinished uploads could not be noted', {
          detail: err instanceof Error ? err.message : String(err),
        })
      })
    }
  }, [runner])

  const ready = kv.ready
  useEffect(() => {
    if (!ready) return
    const store = live.current.kv
    store
      .getItem(INTERRUPTED_KEY)
      .then((raw) => {
        const count = raw === null ? 0 : Number(raw)
        if (!Number.isInteger(count) || count <= 0) return
        notice({
          title: t('net.upload.interruptedTitle'),
          message: t('net.upload.interrupted', { count }),
        })
        return store.removeItem(INTERRUPTED_KEY)
      })
      .catch((err: unknown) => {
        logger.warn(LOG_SCOPE, 'the unfinished uploads could not be read', {
          detail: err instanceof Error ? err.message : String(err),
        })
      })
    // Once per start of the app, when the store can be read.
  }, [ready])

  const value = useMemo((): NetUploadsValue | null => {
    if (runner === null) return null
    return {
      items,
      runner,
      pick: (target, dir) => {
        const now = live.current.kit
        if (now === null) return
        // A picker the person closed picks nothing. One the platform could not open is said, not swallowed.
        now.pickFiles({ multiple: true }).then(
          (files) => runner.dispatch({ kind: 'add', target, dir, files }),
          (err: unknown) => {
            logger.warn(LOG_SCOPE, 'the file picker failed', {
              detail: err instanceof Error ? err.message : String(err),
            })
            notice({ title: t('net.upload.pickFailedTitle'), message: t('net.upload.pickFailed') })
          },
        )
      },
      listen: (listener) => {
        listeners.current.add(listener)
        return () => {
          listeners.current.delete(listener)
        }
      },
    }
  }, [runner, items, notice, t])

  return <NetUploadsContext.Provider value={value}>{children}</NetUploadsContext.Provider>
}

/** The uploads of one machine, for its Files view. `onArrived` runs when one of its files has landed. */
export function useHostUploads(hostId: string, onArrived: ArrivedListener): ShareUploads | null {
  const value = useContext(NetUploadsContext)
  const arrived = useRef(onArrived)
  arrived.current = onArrived
  const listen = value?.listen
  useEffect(() => {
    if (listen === undefined) return
    return listen((item) => {
      if (item.address.hostId === hostId) arrived.current(item)
    })
  }, [listen, hostId])
  return useMemo((): ShareUploads | null => {
    if (value === null) return null
    const { runner } = value
    return {
      items: uploadsOf(value.items, hostId),
      pick: value.pick,
      add: (target, dir, files) => runner.dispatch({ kind: 'add', target, dir, files }),
      cancel: runner.cancel,
      retry: (id) => runner.dispatch({ kind: 'retry', id }),
      replace: (id) => runner.dispatch({ kind: 'replace', id }),
      copy: (id) => runner.dispatch({ kind: 'copy', id }),
      dismiss: (id) => runner.dispatch({ kind: 'dismiss', id }),
      clear: () => runner.dispatch({ kind: 'clear', hostId }),
    }
  }, [value, hostId])
}

/** For the shell: what closing a machine would cut short. `null` when nothing can upload. */
export function useHostUploadsControl(): HostUploadsControl | null {
  const runner = useContext(NetUploadsContext)?.runner
  return useMemo(
    (): HostUploadsControl | null =>
      runner === undefined
        ? null
        : { unfinished: runner.unfinished, forgetHost: runner.forgetHost },
    [runner],
  )
}
