/**
 * edit-store — one text being edited: the draft on the screen and what the machine holds, with one Save and one
 * Discard. It lives outside the views, so a window that changes layout or a save that answers late finds it where it
 * was. Nothing is written until the person saves, and what they wrote is never dropped by an answer:
 *
 * - a file that changed on the machine writes nothing and waits for a choice (`conflict`);
 * - when nobody knows whether a save went through, the file is read again before the next one (`reread`);
 * - a text saved while the person kept typing is saved as it was, and the rest is still a draft;
 * - marks the phone may have typed by itself are told before they are written, never changed.
 */
import { newMarks, type NewMarks } from './edit-marks.js'
import { fromShown, toShown, type TextShape } from './edit-text.js'
import type {
  CurrentFile,
  EditOpened,
  EditText,
  LostAccess,
  SaveAnswer,
  SavedFile,
  SaveMode,
} from './edit-wire.js'
import { reasonOfError } from './net-problem.js'

export interface EditTarget {
  /** Share-relative. */
  readonly path: string
  readonly name: string
}

/** What the last save left to say. */
export interface SaveNote {
  readonly how: 'saved' | 'copied'
  readonly lostAccess: LostAccess | null
  /** A temporary copy the machine still holds; the save is good. */
  readonly leftover: string | null
}

/** What stands on the machine instead of the opened file. A `null` hash: too long, or no longer text, to edit. */
export type StandingFile = Pick<CurrentFile, 'sha256' | 'modifiedAt'>
export interface EditConflict {
  /** `null`: the file is gone. */
  readonly current: StandingFile | null
}

export interface ReadyEdit {
  readonly phase: 'ready'
  readonly target: EditTarget
  readonly shape: TextShape
  /** What the machine holds, as the field shows it. */
  readonly base: string
  readonly sha256: string
  readonly modifiedAt: number | null
  readonly write: EditText['write']
  readonly draft: string
  /** Changes when the draft is replaced from outside the field, which then starts afresh. */
  readonly epoch: number
  readonly busy: boolean
  /** Busy with a read alone: nothing is being written, so a copy need not wait for it. */
  readonly reading: boolean
  /** Read the file again before the next save over it. */
  readonly reread: boolean
  /** The text of a save nobody answered for: when the machine holds it, that save went through. */
  readonly unconfirmed: string | null
  readonly note: SaveNote | null
  /** The file is no longer the one that was opened; `current` is `null` when it is gone. */
  readonly conflict: EditConflict | null
}

export type EditState =
  | { readonly phase: 'opening'; readonly target: EditTarget }
  | {
      readonly phase: 'refused'
      readonly target: EditTarget
      readonly reason: string | null
      readonly detail: string | null
    }
  | ReadyEdit

/** A step that did not work; the draft is still there. */
export interface EditProblem {
  /** `unknown`: the file may have been written. */
  /** `unchecked`: the file could not be read after a save nobody answered for. */
  readonly kind: 'refused' | 'unknown' | 'unchecked' | 'reload'
  readonly reason: string | null
  readonly detail: string | null
  readonly retry: () => void
}

export interface EditStoreDeps {
  readonly target: EditTarget
  readonly open: (path: string) => Promise<EditOpened>
  readonly save: (path: string, text: string, mode: SaveMode) => Promise<SaveAnswer>
  readonly onSaved: (saved: SavedFile, how: SaveNote['how']) => void
  readonly onProblem: (problem: EditProblem) => void
  /** The text has marks the file had not. `false`: the person goes back to it, and nothing is written. */
  readonly acceptMarks: (found: NewMarks) => Promise<boolean>
}

export interface EditStore {
  readonly get: () => EditState
  readonly subscribe: (listener: () => void) => () => void
  /** Reads the file (again): on start, after a refusal, and for "Reload from the machine". */
  readonly load: () => Promise<void>
  readonly write: (draft: string) => void
  /** Back to what the machine holds: read again when a save nobody answered for may have changed it. */
  readonly discard: () => void
  readonly save: () => Promise<void>
  readonly saveCopy: () => Promise<void>
  /** Writes a file that was deleted meanwhile. */
  readonly createAgain: () => Promise<void>
  /** Over the version the person was told about, and no other. */
  readonly overwrite: () => Promise<void>
  readonly dismissConflict: () => void
}

export const isDirty = (state: EditState): boolean =>
  state.phase === 'ready' && state.draft !== state.base

/** What the machine holds is not known: a save got no answer and the file was not read since. */
export const isUncertain = (state: EditState): boolean =>
  state.phase === 'ready' && state.unconfirmed !== null

/** Leaving now would lose something: changes, or a save that has not answered. */
export const holdsWork = (state: EditState): boolean =>
  state.phase === 'ready' && (state.busy || state.draft !== state.base)

function readyFrom(target: EditTarget, text: EditText, epoch: number): ReadyEdit {
  const { shown, shape } = toShown(text.text)
  return {
    phase: 'ready',
    target,
    shape,
    base: shown,
    sha256: text.sha256,
    modifiedAt: text.modifiedAt,
    write: text.write,
    draft: shown,
    epoch,
    busy: false,
    reading: false,
    reread: false,
    unconfirmed: null,
    note: null,
    conflict: null,
  }
}

/** The machine holds `text` now: the draft is kept, and counts as changed only where it differs. */
function rebased(
  state: ReadyEdit,
  text: string,
  held: Pick<CurrentFile, 'modifiedAt'>,
  sha256: string,
): ReadyEdit {
  const { shown, shape } = toShown(text)
  return { ...state, base: shown, shape, sha256, modifiedAt: held.modifiedAt, unconfirmed: null }
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function createEditStore(deps: EditStoreDeps): EditStore {
  let state: EditState = { phase: 'opening', target: deps.target }
  const listeners = new Set<() => void>()
  /** The step that may still speak: a copy asked for during a read takes over from it. */
  let step = 0
  let asking = false
  /** The draft whose marks the person accepted. */
  let accepted: string | null = null

  const set = (next: EditState): void => {
    state = next
    for (const listener of listeners) listener()
  }
  const change = (patch: Partial<Omit<ReadyEdit, 'phase'>>): void => {
    if (state.phase === 'ready') set({ ...state, ...patch })
  }

  const read = async (path: string): Promise<EditOpened> => {
    try {
      return await deps.open(path)
    } catch (err: unknown) {
      const reason = reasonOfError(err)
      return {
        kind: 'refused',
        reason: reason ?? 'failed',
        detail: reason === null ? messageOf(err) : null,
      }
    }
  }

  /** Ends a step whatever happened in it: the editor never stays busy with nothing under way. */
  const release = (mine: number): void => {
    if (mine === step && state.phase === 'ready' && state.busy)
      change({ busy: false, reading: false })
  }

  const load = async (): Promise<void> => {
    const before = state
    const mine = step + 1
    if (before.phase === 'ready') {
      if (before.busy) return
      step = mine
      change({ busy: true, reading: true, conflict: null })
    } else {
      step = mine
      set({ phase: 'opening', target: before.target })
    }
    const opened = await read(before.target.path)
    if (mine !== step) return
    if (opened.kind === 'text')
      return set(readyFrom(before.target, opened, before.phase === 'ready' ? before.epoch + 1 : 0))
    const { reason, detail } = opened
    if (before.phase !== 'ready')
      return set({ phase: 'refused', target: before.target, reason, detail })
    release(mine)
    deps.onProblem({ kind: 'reload', reason, detail, retry: () => void load() })
  }

  const saved = (answer: SavedFile, text: string, how: SaveNote['how']): void => {
    if (state.phase !== 'ready') return
    const { lostAccess, leftover } = answer
    set({
      ...rebased(state, text, answer, answer.sha256),
      target: { path: answer.path, name: answer.name },
      busy: false,
      reading: false,
      // Without its time, the next question about it could not say when it was saved: it is read first.
      reread: answer.modifiedAt === null,
      note: { how, lostAccess, leftover },
      conflict: null,
    })
    deps.onSaved(answer, how)
  }

  /**
   * Reads the file before a save over it. `null`: the save must not go on (there is a conflict or a problem, already
   * told, or the machine already holds the text).
   */
  const reopened = async (
    text: string,
    mine: number,
    again: () => void,
  ): Promise<ReadyEdit | null> => {
    if (state.phase !== 'ready') return null
    const { target } = state
    change({ reading: true })
    const now = await read(target.path)
    if (mine !== step || state.phase !== 'ready') return null
    const conflict = (current: StandingFile | null): null => {
      change({ busy: false, reading: false, reread: false, conflict: { current } })
      return null
    }
    if (now.kind === 'text') {
      if (now.text === text) {
        const { sha256, size, modifiedAt } = now
        saved(
          { kind: 'saved', ...target, sha256, size, modifiedAt, lostAccess: null, leftover: null },
          text,
          'saved',
        )
        change({ reread: false })
        return null
      }
      if (now.text === state.unconfirmed) set(rebased(state, now.text, now, now.sha256))
      else if (now.sha256 !== state.sha256) return conflict(now)
      change({ reading: false, reread: false, modifiedAt: now.modifiedAt })
      return state
    }
    if (now.reason === 'not-found') return conflict(null)
    if (now.reason === 'too-large' || now.reason === 'not-text')
      return conflict({ sha256: null, modifiedAt: null })
    release(mine)
    const { reason, detail } = now
    const kind = state.unconfirmed === null ? 'refused' : 'unchecked'
    deps.onProblem({ kind, reason, detail, retry: again })
    return null
  }

  const accepts = async (found: NewMarks, draft: string): Promise<boolean> => {
    if (asking) return false
    asking = true
    try {
      if (!(await deps.acceptMarks(found))) return false
      accepted = draft
      return true
    } finally {
      asking = false
    }
  }

  type Kind = 'replace' | 'copy' | 'create'
  const run = async (kind: Kind, expect: string | null, checked: boolean): Promise<void> => {
    if (state.phase !== 'ready') return
    const { base, draft } = state
    const found = draft === accepted ? null : newMarks(base, draft)
    if (found !== null && !(await accepts(found, draft))) return
    if (state.phase !== 'ready') return
    // A copy writes another file: it waits for a write, not for a read.
    if (state.busy && !(kind === 'copy' && state.reading)) return
    step += 1
    const mine = step
    const text = fromShown(state.shape, state.draft)
    change({ busy: true, reading: false, conflict: null, note: null })
    try {
      await write(kind, expect, checked, text, mine)
    } finally {
      release(mine)
    }
  }

  const write = async (
    kind: Kind,
    expect: string | null,
    checked: boolean,
    text: string,
    mine: number,
  ): Promise<void> => {
    if (state.phase !== 'ready') return
    const again = (): void => void run(kind, expect, checked)
    if (kind === 'replace' && state.reread && !checked) {
      const ready = await reopened(text, mine, again)
      if (ready === null) return
    }
    const mode: SaveMode =
      kind === 'replace' ? { mode: 'replace', expect: expect ?? state.sha256 } : { mode: kind }
    const answer = await deps.save(state.target.path, text, mode)
    switch (answer.kind) {
      case 'saved':
        return saved(answer, text, kind === 'copy' ? 'copied' : 'saved')
      case 'changed':
        return change({ busy: false, conflict: { current: answer.current } })
      case 'unknown':
        change({ busy: false, ...(kind === 'copy' ? {} : { reread: true, unconfirmed: text }) })
        return deps.onProblem({
          kind: 'unknown',
          reason: null,
          detail: answer.detail,
          // Any save that follows reads the file first; a copy is simply made again.
          retry: () => void run(kind === 'copy' ? 'copy' : 'replace', null, false),
        })
      case 'refused':
        // The name is taken: by the save before, when nobody knew how it ended, or by somebody else.
        if (kind === 'create' && answer.reason === 'exists') {
          if ((await reopened(text, mine, again)) === null) return
          // It is there again as it was opened: an ordinary save.
          return write('replace', null, true, text, mine)
        }
        change({ busy: false })
        return deps.onProblem({
          kind: 'refused',
          reason: answer.reason,
          detail: answer.detail,
          retry: again,
        })
    }
  }

  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    load,
    write: (draft) => change({ draft }),
    discard: () => {
      if (state.phase !== 'ready' || state.busy) return
      if (isUncertain(state)) return void load()
      change({ draft: state.base, epoch: state.epoch + 1, note: null })
    },
    save: () => run('replace', null, false),
    saveCopy: () => run('copy', null, true),
    createAgain: () => run('create', null, true),
    overwrite: async () => {
      const current = state.phase === 'ready' ? state.conflict?.current : null
      if (current?.sha256 === undefined || current.sha256 === null) return
      await run('replace', current.sha256, true)
    },
    dismissConflict: () => change({ conflict: null }),
  }
}
