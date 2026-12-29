import type { TileConfirm } from '@dominevo/types'
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react'

/** One request from the host to open a card's own confirmation. `id` is unique per request. */
export interface DeviceConfirmRequest {
  readonly id: number
  readonly word: TileConfirm
}

interface DeviceConfirmRequestValue {
  readonly request: DeviceConfirmRequest | null
  /** True for the first taker of a request only: a request opens a prompt at most once. */
  readonly take: (id: number) => boolean
}

const DeviceConfirmRequestContext = createContext<DeviceConfirmRequestValue | null>(null)

/**
 * Lends the card a host's request to open a confirmation it already has. The request only
 * ARMS the prompt: nothing runs until the user confirms inside it. A request nobody can
 * serve (no such control, or a disabled one) stays held until the host drops it.
 */
export function DeviceConfirmRequestProvider({
  request,
  children,
}: {
  readonly request: DeviceConfirmRequest | null
  readonly children: ReactNode
}): ReactElement {
  const lastTaken = useRef(0)
  const value = useMemo<DeviceConfirmRequestValue>(
    () => ({
      request,
      take: (id) => {
        if (id <= lastTaken.current) return false
        lastTaken.current = id
        return true
      },
    }),
    [request],
  )
  return (
    <DeviceConfirmRequestContext.Provider value={value}>
      {children}
    </DeviceConfirmRequestContext.Provider>
  )
}

/**
 * A control that owns the confirmation for `word` calls `open` when the host asks for it.
 * `enabled` false (no such action right now) leaves the request for a later render.
 */
export function useConfirmRequest(
  word: TileConfirm | undefined,
  enabled: boolean,
  open: () => void,
): void {
  const ctx = useContext(DeviceConfirmRequestContext)
  const request = ctx?.request ?? null
  useEffect(() => {
    if (ctx === null || request === null || word === undefined || !enabled) return
    if (request.word !== word) return
    if (ctx.take(request.id)) open()
  }, [ctx, request, word, enabled, open])
}

/** A press must start this long after a prompt appeared to confirm it: a double press never does. */
export const REQUEST_SETTLE_MS = 400

/** The slice of a key event the guard reads. */
export interface GuardKeyEvent {
  readonly key: string
  readonly repeat: boolean
}

export interface RequestedPromptGuard {
  /** The user opened the prompt with a press: that press is over. */
  readonly opened: () => void
  /** The host opened the prompt just now. Ignored while a prompt is already open. */
  readonly requested: () => void
  /** The prompt is closed. */
  readonly closed: () => void
  /** A pointer went down on the confirming control. */
  readonly pointerDown: () => void
  /**
   * A key went down on it: only a fresh Enter or Space starts a press. A held Enter clicks again at each
   * repeat, so a repeat of it proves a held key; a held Space clicks once, when it is let go, so its
   * repeats matter only where nobody saw it go down.
   */
  readonly keyDown: (event: GuardKeyEvent) => void
  /**
   * May this click confirm? Only if its press began after the prompt had settled, whoever opened it.
   * A click produced by a key held since before the prompt is refused until the key is pressed again.
   * With no press seen, only an assistive-technology click (`detail` 0) after the settle time counts:
   * a pointer click whose press began elsewhere does not.
   */
  readonly clickAllowed: (detail: number) => boolean
}

/** A monotonic clock: a change of the wall clock never settles (or unsettles) a prompt. */
const now = (): number => performance.now()

/** Keeps the press that opened a prompt, or one that was going already, from confirming it. */
export function useRequestedPromptGuard(): RequestedPromptGuard {
  const open = useRef(false)
  const openedAt = useRef<number | null>(null)
  const startedAt = useRef<number | null>(null)
  const heldKey = useRef(false)
  return useMemo<RequestedPromptGuard>(
    () => ({
      opened: () => {
        open.current = true
        openedAt.current = now()
        startedAt.current = null
        heldKey.current = false
      },
      requested: () => {
        if (open.current) return
        open.current = true
        openedAt.current = now()
      },
      closed: () => {
        open.current = false
        openedAt.current = null
      },
      pointerDown: () => {
        startedAt.current = now()
        heldKey.current = false
      },
      keyDown: (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        if (event.repeat) {
          if (event.key === 'Enter' || startedAt.current === null) heldKey.current = true
          return
        }
        heldKey.current = false
        startedAt.current = now()
      },
      clickAllowed: (detail) => {
        const opened = openedAt.current
        const started = startedAt.current
        startedAt.current = null
        if (opened === null || heldKey.current) return false
        if (started !== null) return started >= opened + REQUEST_SETTLE_MS
        return detail === 0 && now() >= opened + REQUEST_SETTLE_MS
      },
    }),
    [],
  )
}
