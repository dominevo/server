/**
 * What the shell said before the page was there to hear it.
 *
 * The shell sends `hello` and `theme` when the document has loaded. A `session-cookie` app in the
 * viewer's native WebView gets no second pair after its `ready`, and the page under `useAppShell` is
 * mounted later than the load: it waits for the texts and for the session. So the listener is
 * attached before the first render and what it heard is kept for every layout that mounts afterwards.
 */
import type { ShellToAppMessage } from '@dominevo/types'
import { acceptShellMessage, shellEndpointOf } from './app-shell-bridge'

type ShellThemeMode = Extract<ShellToAppMessage, { readonly type: 'theme' }>['mode']

export interface ShellGreeting {
  readonly framed: boolean
  /** `null` until the shell named one. */
  readonly mode: ShellThemeMode | null
}

const SILENCE: ShellGreeting = { framed: false, mode: null }
let heard: ShellGreeting = SILENCE

export function shellGreeting(): ShellGreeting {
  return heard
}

/** Starts from silence; the returned function stops listening and forgets. */
export function listenForShellGreeting(win: Window = window): () => void {
  heard = SILENCE
  const endpoint = shellEndpointOf(win)
  const listener = (event: MessageEvent): void => {
    const message = acceptShellMessage(event, endpoint)
    if (message?.type === 'hello') heard = { ...heard, framed: true }
    else if (message?.type === 'theme') heard = { ...heard, mode: message.mode }
  }
  win.addEventListener('message', listener)
  return () => {
    win.removeEventListener('message', listener)
    heard = SILENCE
  }
}
