/**
 * useAppShell — the admin UI as an app inside the viewer shell (D1096).
 *
 * `framed` turns true only after the shell's `hello`; the admin then keeps its own
 * sidebar and top bar but drops what the shell owns (account, theme, language,
 * release). A page framed without a hello, or opened standalone, is unchanged. The
 * hook announces `ready` once, routes a `navigate` message, and reports the current
 * path so the drawer marks the active entry. A `hello` or a theme that came before the page was
 * mounted counts too (`lib/app-shell-greeting.ts`).
 */
import { useThemeMode } from '@dominevo/ui-library'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  acceptShellMessage,
  shellEndpointOf,
  shellPathOf,
  shellSenderOf,
} from '../lib/app-shell-bridge'
import { shellGreeting } from '../lib/app-shell-greeting'

/** A search the shell asked for; `id` changes on every request so the same text can be asked twice. */
export interface ShellSearchRequest {
  readonly id: number
  readonly query: string
}

export interface AppShellState {
  readonly framed: boolean
  readonly search: ShellSearchRequest | null
}

export function useAppShell(): AppShellState {
  const navigate = useNavigate()
  const location = useLocation()
  const path = shellPathOf(location)
  const latestPath = useRef(path)
  latestPath.current = path
  const [framed, setFramed] = useState(() => shellGreeting().framed)
  const [search, setSearch] = useState<ShellSearchRequest | null>(null)
  const theme = useThemeMode()
  const setMode = theme?.setMode
  const searchCount = useRef(0)
  const send = useMemo(() => shellSenderOf(), [])

  useEffect(() => {
    const endpoint = shellEndpointOf()
    const listener = (event: MessageEvent): void => {
      const message = acceptShellMessage(event, endpoint)
      if (message === null) return
      if (message.type === 'hello') setFramed(true)
      else if (message.type === 'navigate') navigate(message.path)
      else if (message.type === 'search') {
        searchCount.current += 1
        setSearch({ id: searchCount.current, query: message.query })
      } else if (message.type === 'theme') setMode?.(message.mode)
    }
    window.addEventListener('message', listener)
    const early = shellGreeting()
    if (early.framed) setFramed(true)
    if (early.mode !== null) setMode?.(early.mode)
    // `ready` asks the shell for its hello; the listener is attached first so the answer is not missed.
    send?.({ dominevo: 'app-bridge', v: 1, type: 'ready', path: latestPath.current })
    return () => window.removeEventListener('message', listener)
  }, [navigate, send, setMode])

  useEffect(() => {
    send?.({ dominevo: 'app-bridge', v: 1, type: 'path', path, title: document.title })
  }, [send, path])

  return { framed, search }
}
