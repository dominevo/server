/**
 * OpenFiles — the file a person opened, held above the views: what is on the screen, the text being edited and the
 * file being shared. A window that changes layout, and a view that goes away, lose nothing. Leaving a text with
 * changes always asks, whoever asks to leave (`whenFree`). Without a provider, or on a viewer whose kit cannot
 * show files, `useOpenFiles()` is `null` and a file is downloaded instead.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Platform } from 'react-native'
import * as kit from '@dominevo/viewer-kit'
import { useAuthHeaders, useConfirm, useHubUrl, useNotice } from '@dominevo/viewer-kit'
import { createEditStore, holdsWork, type EditStore } from './edit-store.js'
import { openEdit, saveEdit } from './edit-wire.js'
import { editProblemWords } from './edit-words.js'
import { useNetActions } from './net-api.js'
import { supportsFileScreens } from './net-gate.js'
import { saidBy } from './net-problem.js'
import { checkShareFile } from './net-transfer.js'
import { useProblem, type ShowProblem } from './NetProblem.js'
import {
  coversArea,
  isMediaOpen,
  savedAs,
  viewOf,
  type OpenFile,
  type OpenState,
} from './open-file.js'
import { useFileDownload } from './use-file-download.js'
import { useFileShare, type FileSharing } from './use-file-share.js'
import { useNetT } from './use-net-t.js'

export interface OpenFiles {
  readonly state: OpenState | null
  /** The file takes the place of the Files area. */
  readonly covers: boolean
  /** The text being edited; `null` while a file is only looked at. */
  readonly editor: EditStore | null
  readonly sharing: FileSharing
  /** Changes when a save changed a folder: a list on the screen reads again. */
  readonly revision: number
  readonly open: (file: OpenFile) => void
  readonly edit: (file: OpenFile) => void
  readonly back: () => void
  /** Runs once nothing is open: at once, or after the person agreed to lose their changes. */
  readonly whenFree: (run: () => void) => void
  readonly download: (file: OpenFile) => void
  /** Opens the same file again, after it did not. */
  readonly retry: () => void
  /** The player or the picture could not be drawn. */
  readonly mediaFailed: () => void
}

/** The kit's exports are the same for the whole life of the bundle. */
const HAS_FILE_SCREENS = supportsFileScreens(kit)
const OpenFilesContext = createContext<OpenFiles | null>(null)

export function useOpenFiles(): OpenFiles | null {
  return useContext(OpenFilesContext)
}

export function OpenFilesProvider({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  return HAS_FILE_SCREENS ? <Provider>{children}</Provider> : <>{children}</>
}

/** The state, and its latest value for an answer that comes late. */
function useOpenState(): readonly [
  OpenState | null,
  () => OpenState | null,
  (s: OpenState | null) => void,
] {
  const [state, setState] = useState<OpenState | null>(null)
  const now = useRef<OpenState | null>(null)
  const get = useCallback((): OpenState | null => now.current, [])
  const set = useCallback((next: OpenState | null): void => {
    now.current = next
    setState(next)
  }, [])
  return [state, get, set]
}

/** The problem sheet, or a notice over the media window, which the sheet would open behind. */
function useTell(get: () => OpenState | null): ShowProblem {
  const t = useNetT()
  const notice = useNotice()
  const problem = useProblem()
  return useCallback<ShowProblem>(
    (shown) => {
      if (isMediaOpen(get())) notice({ title: t(shown.titleKey), message: t(shown.bodyKey) })
      else problem(shown)
    },
    [get, notice, problem, t],
  )
}

function useEditor(
  get: () => OpenState | null,
  set: (s: OpenState | null) => void,
  tell: ShowProblem,
) {
  const t = useNetT()
  const confirm = useConfirm()
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const wire = useRef({ hubUrl, headers })
  wire.current = { hubUrl, headers }
  const [editor, setEditor] = useState<EditStore | null>(null)
  const [revision, setRevision] = useState(0)
  const now = useRef<EditStore | null>(null)

  const start = useCallback(
    (file: OpenFile): void => {
      const isMine = (): boolean => now.current === store
      const store: EditStore = createEditStore({
        target: { path: file.address.path, name: file.name },
        open: (path) => openEdit(wire.current, { ...file.address, path }),
        save: (path, text, mode) => saveEdit(wire.current, { ...file.address, path }, text, mode),
        acceptMarks: ({ marks, line }) =>
          confirm({
            title: t('net.edit.marks.title'),
            message: t('net.edit.marks.message', { marks: marks.join(' '), line }),
            cancelLabel: t('net.edit.marks.back'),
            confirmLabel: t('net.edit.marks.keep'),
          }),
        onSaved: (saved) => {
          setRevision((n) => n + 1)
          const state = get()
          if (isMine() && state !== null) set({ ...state, file: savedAs(state.file, saved) })
        },
        onProblem: (raised) => {
          // The person left while the machine was answering.
          if (!isMine()) return
          const words = editProblemWords(raised)
          tell({
            ...words,
            onRetry: raised.retry,
            ...(words.offerCopy
              ? { other: { labelKey: 'net.edit.saveCopy', onPress: () => void store.saveCopy() } }
              : {}),
          })
        },
      })
      now.current = store
      setEditor(store)
      void store.load()
    },
    [confirm, get, set, t, tell],
  )
  const drop = useCallback((): void => {
    now.current = null
    setEditor(null)
  }, [])
  const current = useCallback((): EditStore | null => now.current, [])
  return { editor, revision, start, drop, current }
}

/** A browser tab closed or reloaded over unsaved changes asks too. */
function useAskBeforeUnload(editor: EditStore | null): void {
  useEffect(() => {
    if (Platform.OS !== 'web' || editor === null) return
    const ask = (event: BeforeUnloadEvent): void => {
      if (holdsWork(editor.get())) event.preventDefault()
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [editor])
}

function Provider({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const t = useNetT()
  const confirm = useConfirm()
  const actions = useNetActions()
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const [state, get, set] = useOpenState()
  const tell = useTell(get)
  const download = useFileDownload(tell)
  const sharing = useFileShare(tell)
  const { editor, revision, start, drop, current } = useEditor(get, set, tell)
  useAskBeforeUnload(editor)

  const look = useCallback(
    (file: OpenFile): void => {
      drop()
      const asked: OpenState = { file, view: viewOf(file), editing: null }
      set(asked)
      if (asked.view.view !== 'asking') return
      const { hostId, shareId, path } = file.address
      actions.fileInfo(hostId, shareId, path).then(
        (info) => {
          if (get() !== asked) return
          if (info.kind === 'refused')
            return set({
              ...asked,
              view: { view: 'failed', reason: info.reason, detail: info.detail ?? null },
            })
          const known = { ...file, size: info.size, modifiedAt: info.modifiedAt }
          set({ ...asked, file: known, view: viewOf(known) })
        },
        (err: unknown) => {
          if (get() !== asked) return
          set({ ...asked, view: { view: 'failed', ...saidBy(err) } })
        },
      )
    },
    [actions, drop, get, set],
  )

  const mayLeave = useCallback(async (): Promise<boolean> => {
    const editing = current()?.get()
    if (editing === undefined || !holdsWork(editing)) return true
    const busy = editing.phase === 'ready' && editing.busy
    return confirm({
      title: t('net.edit.leaveTitle'),
      message: t(busy ? 'net.edit.leaveBusy' : 'net.edit.leaveMessage', {
        name: editing.target.name,
      }),
      cancelLabel: t('net.edit.stay'),
      confirmLabel: t('net.edit.leave'),
      destructive: true,
    })
  }, [confirm, current, t])

  const whenFree = useCallback(
    (run: () => void): void => {
      if (get() === null) return run()
      void mayLeave().then((free) => {
        if (!free) return
        drop()
        set(null)
        run()
      })
    },
    [drop, get, mayLeave, set],
  )

  const back = useCallback((): void => {
    void mayLeave().then((free) => {
      const open = get()
      if (!free || open === null) return
      if (open.editing === 'view') return look(open.file)
      drop()
      set(null)
    })
  }, [drop, get, look, mayLeave, set])

  const mediaFailed = useCallback((): void => {
    const open = get()
    if (open === null || !isMediaOpen(open)) return
    const instead = (view: OpenState['view']): void => {
      if (get() === open) set({ ...open, view })
    }
    // The player does not say why: the plane does, when it is the one that refused.
    checkShareFile({ hubUrl, headers }, open.file.address).then(
      () => instead({ view: 'none', none: { why: 'format' } }),
      (err: unknown) => instead({ view: 'failed', ...saidBy(err) }),
    )
  }, [get, headers, hubUrl, set])

  const value = useMemo(
    (): OpenFiles => ({
      state,
      covers: coversArea(state),
      editor,
      sharing,
      revision,
      open: (file) => whenFree(() => look(file)),
      edit: (file) => {
        const from = get() === null ? 'list' : 'view'
        set({ file, view: viewOf(file), editing: from })
        start(file)
      },
      back,
      whenFree,
      download: (file) => void download(file),
      retry: () => {
        const open = get()
        if (open !== null) look(open.file)
      },
      mediaFailed,
    }),
    [
      state,
      editor,
      sharing,
      revision,
      whenFree,
      look,
      get,
      set,
      start,
      back,
      download,
      mediaFailed,
    ],
  )
  return <OpenFilesContext.Provider value={value}>{children}</OpenFilesContext.Provider>
}
