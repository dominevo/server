/**
 * text-reader — the text of one file while it is on the screen: its end first when it is long, earlier lines on
 * request, and what it gains while it is followed. It decides what every answer of the plane means and holds the lines
 * for the kit's text view; when to ask again is the screen's choice. Pure over `read` and the kit's line functions.
 */
import type { PlainLogLine } from '@dominevo/viewer-kit'
import type { ByteRange } from './byte-read.js'
import { isAborted } from './byte-http.js'
import { looksLikeText, type NoPreview } from './file-kind.js'
import {
  EDIT_MAX_BYTES,
  FOLLOW_TIMEOUT_MS,
  PROBE_BYTES,
  READ_TIMEOUT_MS,
  TEXT_CHUNK_BYTES,
} from './file-limits.js'
import { saidBy } from './net-problem.js'
import {
  appendBytes,
  canLoadEarlier,
  earlierRange,
  followStep,
  isUtf8,
  laterRange,
  openWindow,
  prependBytes,
  trimWindow,
  type RangeBytes,
  type ReadPiece,
  type TextWindow,
} from './text-window.js'

/** The kit's own line functions: line ids hold the reader's place when text arrives on either side. */
export interface LineOps {
  readonly whole: (text: string) => readonly PlainLogLine[]
  readonly append: (lines: readonly PlainLogLine[], text: string) => readonly PlainLogLine[]
  readonly prepend: (lines: readonly PlainLogLine[], text: string) => readonly PlainLogLine[]
}

export interface ReadyText {
  readonly phase: 'ready'
  /** Changes when the text was read from the start again: the view then starts afresh. */
  readonly run: number
  readonly lines: readonly PlainLogLine[]
  readonly window: TextWindow
  /** Whether every byte is valid UTF-8; `null` when the file is not held whole, or is too long to edit anyway. */
  readonly utf8: boolean | null
  readonly loadingEarlier: boolean
  /** The file got shorter and was read again. */
  readonly restarted: boolean
  /** The last read of what it gained did not work. */
  readonly stalled: boolean
}

export type TextState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'failed'; readonly reason: string | null; readonly detail: string | null }
  | { readonly phase: 'none'; readonly none: NoPreview }
  | ReadyText

export interface TextReaderDeps {
  /** Rejects after `timeoutMs` without the whole answer. */
  readonly read: (range: ByteRange, signal: AbortSignal, timeoutMs: number) => Promise<RangeBytes>
  readonly lines: LineOps
  /** The name says nothing about the file: its first bytes decide. */
  readonly probe: boolean
  /** More may come after the end. */
  readonly grows: boolean
  /** Earlier lines were asked for and did not come. */
  readonly onEarlierFailed: (reason: string | null, detail: string | null) => void
}

export interface TextReader {
  readonly get: () => TextState
  readonly subscribe: (listener: () => void) => () => void
  readonly load: () => Promise<void>
  readonly loadEarlier: () => Promise<void>
  /** Asks once for what the file gained. `false`: it did not work, wait longer before the next. */
  readonly poll: () => Promise<boolean>
  readonly stop: () => void
}

type Opened =
  | { readonly kind: 'text'; readonly piece: ReadPiece }
  | { readonly kind: 'none'; readonly none: NoPreview }

const EMPTY: ReadPiece = { bytes: new Uint8Array(), from: 0, size: 0 }
const none = (why: 'binary' | 'no-parts'): Opened => ({ kind: 'none', none: { why } })

function pieceOf(answer: RangeBytes): ReadPiece | null {
  switch (answer.kind) {
    case 'part':
      return answer
    case 'whole':
      return { bytes: answer.bytes, from: 0, size: answer.size }
    case 'past-end':
      return EMPTY
    case 'unwanted':
      return null
  }
}

/** The lines after a cut inside the first of them. */
function withHead(lines: readonly PlainLogLine[], head: string | null): readonly PlainLogLine[] {
  const [first, ...rest] = lines
  return head === null || first === undefined ? lines : [{ ...first, text: head }, ...rest]
}

export function createTextReader(deps: TextReaderDeps): TextReader {
  let state: TextState = { phase: 'loading' }
  let reading = new AbortController()
  let polling = false
  let runs = 0
  const listeners = new Set<() => void>()

  const set = (next: TextState): void => {
    state = next
    for (const listener of listeners) listener()
  }
  const change = (patch: Partial<Omit<ReadyText, 'phase'>>): void => {
    if (state.phase === 'ready') set({ ...state, ...patch })
  }

  const open = async (signal: AbortSignal): Promise<Opened> => {
    if (deps.probe) {
      const head = pieceOf(
        await deps.read({ from: 0, to: PROBE_BYTES - 1 }, signal, READ_TIMEOUT_MS),
      )
      if (head === null) return none('no-parts')
      if (!looksLikeText(head.bytes.subarray(0, PROBE_BYTES))) return none('binary')
      if (head.bytes.length >= head.size) return { kind: 'text', piece: head }
    }
    const piece = pieceOf(await deps.read({ last: TEXT_CHUNK_BYTES }, signal, READ_TIMEOUT_MS))
    return piece === null ? none('no-parts') : { kind: 'text', piece }
  }

  const show = (opened: Opened, restarted: boolean): void => {
    if (opened.kind === 'none') return set({ phase: 'none', none: opened.none })
    const { window, text } = openWindow(opened.piece, deps.grows)
    // A name can promise text the file does not hold. Zero bytes alone do not say so: a log can be padded with them.
    if (!looksLikeText(opened.piece.bytes) && !isUtf8(window.chunks))
      return set({ phase: 'none', none: { why: 'binary' } })
    const whole = window.from === 0 && window.size <= EDIT_MAX_BYTES
    runs += 1
    set({
      phase: 'ready',
      run: runs,
      lines: deps.lines.whole(text),
      window,
      utf8: whole ? isUtf8(window.chunks) : null,
      loadingEarlier: false,
      restarted,
      stalled: false,
    })
  }

  const start = async (restarted: boolean): Promise<void> => {
    reading.abort()
    const mine = new AbortController()
    reading = mine
    try {
      const opened = await open(mine.signal)
      if (!mine.signal.aborted) show(opened, restarted)
    } catch (err: unknown) {
      if (mine.signal.aborted || isAborted(err)) return
      // A text already on the screen stays there: only its end could not be read.
      if (state.phase === 'ready') change({ stalled: true, loadingEarlier: false })
      else set({ phase: 'failed', ...saidBy(err) })
    }
  }

  const loadEarlier = async (): Promise<void> => {
    if (state.phase !== 'ready' || state.loadingEarlier || !canLoadEarlier(state.window)) return
    const range = earlierRange(state.window)
    if (range === null) return
    const { signal } = reading
    const { from } = state.window
    change({ loadingEarlier: true })
    try {
      const answer = await deps.read(range, signal, READ_TIMEOUT_MS)
      if (signal.aborted || state.phase !== 'ready') return
      // Meanwhile the first lines may have been let go: the piece no longer touches what is held.
      if (answer.kind !== 'part' || state.window.from !== from)
        return change({ loadingEarlier: false })
      const { window, text } = prependBytes(state.window, answer)
      change({ window, lines: deps.lines.prepend(state.lines, text), loadingEarlier: false })
    } catch (err: unknown) {
      if (signal.aborted || isAborted(err)) return
      change({ loadingEarlier: false })
      const { reason, detail } = saidBy(err)
      deps.onEarlierFailed(reason, detail)
    }
  }

  /** Adds what came. `true` while there is more to ask for at once. */
  const grow = (ready: ReadyText, bytes: Uint8Array, size: number): boolean => {
    const { window, text } = appendBytes(ready.window, bytes, size)
    const lines = deps.lines.append(ready.lines, text)
    const trimmed = trimWindow(window)
    const held = trimmed?.window ?? window
    const left = trimmed === null ? lines : lines.slice(trimmed.lines)
    change({
      window: held,
      lines: withHead(left, trimmed?.head ?? null),
      // Longer than what was checked: the hub has the last word if it is edited.
      ...(held.size > EDIT_MAX_BYTES ? { utf8: null } : {}),
      stalled: false,
    })
    return bytes.length > 0 && held.size > held.to
  }

  const follow = async (signal: AbortSignal): Promise<boolean> => {
    for (;;) {
      if (state.phase !== 'ready') return true
      const answer = await deps.read(laterRange(state.window), signal, FOLLOW_TIMEOUT_MS)
      if (signal.aborted || state.phase !== 'ready') return true
      const step = followStep(state.window, answer)
      switch (step.kind) {
        case 'same':
          if (state.stalled) change({ stalled: false })
          return true
        case 'more':
          if (grow(state, step.bytes, step.size)) continue
          return true
        case 'restart':
          await start(step.shorter)
          return true
        case 'lost':
          change({ stalled: true })
          return false
      }
    }
  }

  const poll = async (): Promise<boolean> => {
    if (polling || state.phase !== 'ready') return true
    polling = true
    const { signal } = reading
    try {
      return await follow(signal)
    } catch (err: unknown) {
      if (signal.aborted || isAborted(err)) return true
      change({ stalled: true })
      return false
    } finally {
      polling = false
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
    load: () => {
      set({ phase: 'loading' })
      return start(false)
    },
    loadEarlier,
    poll,
    stop: () => reading.abort(),
  }
}
