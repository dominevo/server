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

/** A press must start this long after a host-opened prompt appeared to confirm it. */
export const REQUEST_SETTLE_MS = 400

export interface RequestedPromptGuard {
  /** The host opened the prompt just now. */
  readonly requested: () => void
  /** The prompt is closed, or the user opened it by a tap. */
  readonly cleared: () => void
  /** A pointer or key went down on the confirming control. */
  readonly pressStart: () => void
  /**
   * May this click confirm? Always, for a prompt the user opened. For a host-opened one only if
   * its press began after the prompt had settled: a tap already in flight when the prompt
   * appeared (its press began earlier) never confirms it. A click with no press seen (assistive
   * technology) confirms once the prompt has settled.
   */
  readonly clickAllowed: () => boolean
}

/** Keeps a tap that was already under the finger from confirming a prompt a host opened. */
export function useRequestedPromptGuard(): RequestedPromptGuard {
  const openedAt = useRef<number | null>(null)
  const startedAt = useRef<number | null>(null)
  return useMemo<RequestedPromptGuard>(
    () => ({
      requested: () => {
        openedAt.current = Date.now()
      },
      cleared: () => {
        openedAt.current = null
      },
      pressStart: () => {
        startedAt.current = Date.now()
      },
      clickAllowed: () => {
        const opened = openedAt.current
        const started = startedAt.current
        startedAt.current = null
        if (opened === null) return true
        return (started ?? Date.now()) >= opened + REQUEST_SETTLE_MS
      },
    }),
    [],
  )
}
