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
