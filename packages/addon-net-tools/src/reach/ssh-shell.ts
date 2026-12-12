import type { Duplex } from 'node:stream'
import type { NetReachRefusal, NetReachSignIn, NetReachSshTarget } from '@dominevo/types'
import { openPinnedSsh } from './ssh-connect.js'

export interface TerminalSize {
  readonly cols: number
  readonly rows: number
}

/**
 * An interactive shell. `stream` carries the terminal bytes both ways and emits
 * `exit(code?, signal?)` when the remote shell ends; `close` is idempotent and
 * releases the connection on every exit path.
 */
export interface TerminalShell {
  readonly stream: Duplex
  resize(size: TerminalSize): void
  close(): void
}

/** A shell reached through a node stream can also be refused by the stream itself (`dial-failed`, `node-offline` …). */
export interface NodeStreamShellRefusal {
  readonly kind: 'refused'
  readonly reason: string
  readonly detail: string
}

/** A shell opened on THIS process: refused only by the connector's own vocabulary. */
export type LocalShellOpen =
  | { readonly kind: 'shell'; readonly shell: TerminalShell }
  | NetReachRefusal

export type TerminalShellOpen = LocalShellOpen | NodeStreamShellRefusal

/** Opens a shell the way the SFTP does: the pinned host key, then the sign-in. */
export type OpenLocalShell = (
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  size: TerminalSize,
) => Promise<LocalShellOpen>

/** Opens a shell here or, through a node stream, on another node. */
export type OpenShell = (
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  size: TerminalSize,
) => Promise<TerminalShellOpen>

export const TERMINAL_TERM = 'xterm-256color'

export const openPinnedShell: OpenLocalShell = async (target, signIn, size) => {
  const open = await openPinnedSsh(target, signIn)
  if (open.kind !== 'ready') return open
  const { client } = open
  return new Promise<LocalShellOpen>((resolve) => {
    client.shell({ term: TERMINAL_TERM, cols: size.cols, rows: size.rows }, (err, stream) => {
      if (err !== undefined && err !== null) {
        client.end()
        return resolve({ kind: 'refused', reason: 'failed', detail: err.message })
      }
      // The connection dying under an open shell must end the stream, not leave it dangling.
      client.on('error', () => stream.destroy())
      client.once('close', () => stream.destroy())
      resolve({
        kind: 'shell',
        shell: {
          stream,
          resize: ({ cols, rows }) => {
            stream.setWindow(rows, cols, 0, 0)
          },
          close: () => client.end(),
        },
      })
    })
  })
}
