/**
 * The hub's end of a terminal whose SSH shell lives on another node (planning#1168).
 *
 * `reach.sshOfferShell` makes the NODE settle the pinned host key and the sign-in and open the
 * shell; what comes back is an offer, which the hub opens as a node stream. The stream carries
 * `shared/terminal-relay-framing.ts` frames; this module turns them back into the
 * {@link TerminalShell} the WebSocket side already drives, so `terminal.ts` has ONE session
 * routine for a shell opened here and one opened there.
 */
import { Duplex } from 'node:stream'
import type { AddonNodeStreams, IScopedLogger, NodeStreamSession } from '@dominevo/types'
import type { ReachPort } from '../reach-port.js'
import type { OpenShell, TerminalShell, TerminalSize } from '../reach/ssh-shell.js'
import {
  dataFrames,
  encodeFrame,
  FrameDecoder,
  RelayFramingError,
} from '../shared/terminal-relay-framing.js'

export interface RemoteShellDeps {
  readonly reach: ReachPort
  readonly nodeStreams: AddonNodeStreams
  readonly logger: IScopedLogger
}

/**
 * The terminal bytes as a Duplex. Reading yields the shell's output (the data frames); writing
 * sends keystrokes, and a write completes only once the node stream has taken it, so a slow
 * node pushes back on the browser socket. An `exit` frame is surfaced as an `exit` event before
 * the stream ends, an `error` frame or a broken frame as an `error`.
 */
class RelayedShellStream extends Duplex {
  private readonly decoder = new FrameDecoder()

  constructor(
    private readonly session: NodeStreamSession,
    private readonly onFault: (reason: string) => void,
  ) {
    super({ allowHalfOpen: false })
    const wire = session.stream
    wire.on('data', (chunk: Buffer) => this.fromWire(chunk))
    wire.once('end', () => this.push(null))
    wire.on('error', (err: Error) => this.destroy(err))
  }

  private fromWire(chunk: Buffer): void {
    let frames
    try {
      frames = this.decoder.push(chunk)
    } catch (err) {
      const reason = err instanceof RelayFramingError ? err.message : 'bad frame'
      this.onFault(reason)
      this.destroy(new Error(reason))
      return
    }
    for (const f of frames) {
      if (f.type === 'data') {
        if (!this.push(f.payload)) this.session.stream.pause()
      } else if (f.type === 'exit') {
        this.emit('exit', f.code ?? undefined, f.signal ?? undefined)
      } else if (f.type === 'error') {
        this.destroy(new Error(f.reason))
        return
      }
    }
  }

  override _read(): void {
    this.session.stream.resume()
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (err?: Error | null) => void,
  ): void {
    const frames = dataFrames(chunk)
    const last = frames.pop()
    for (const f of frames) this.session.stream.write(f)
    if (last === undefined) return done()
    this.session.stream.write(last, (err) => done(err ?? null))
  }

  override _final(done: (err?: Error | null) => void): void {
    this.session.stream.end(() => done())
  }

  override _destroy(err: Error | null, done: (err?: Error | null) => void): void {
    this.session.end('closed-local')
    done(err)
  }

  resize(size: TerminalSize): void {
    this.session.stream.write(encodeFrame({ type: 'resize', cols: size.cols, rows: size.rows }))
  }
}

/** An `OpenShell` that asks `nodeId` for the shell and opens its offer. */
export function openRemoteShell(deps: RemoteShellDeps, nodeId: string, hostId: string): OpenShell {
  const { reach, nodeStreams, logger } = deps
  const tags = { hostId, nodeId }
  return async (target, signIn, size) => {
    let offered
    try {
      offered = await reach.sshOfferShell(nodeId, hostId, target, signIn, size)
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      logger.warn('net-terminal: the node did not answer the shell request', {
        tags,
        meta: { detail },
      })
      return { kind: 'refused', reason: 'node-unreachable', detail }
    }
    if (offered.kind !== 'offer') return offered
    const opened = await nodeStreams.open(offered.offer)
    if (opened.kind !== 'session') {
      logger.warn('net-terminal: the node stream could not be opened', {
        tags,
        meta: { code: opened.code },
      })
      return { kind: 'refused', reason: opened.code, detail: opened.detail }
    }
    const { session } = opened
    const stream = new RelayedShellStream(session, (reason) =>
      logger.warn('net-terminal: the node sent a bad frame', { tags, meta: { reason } }),
    )
    void session.ended.then((end) =>
      logger.info('net-terminal: node stream ended', {
        tags,
        meta: { reason: end.reason, bytesIn: end.bytesIn, bytesOut: end.bytesOut },
      }),
    )
    logger.info('net-terminal: remote shell attached', { tags })
    const shell: TerminalShell = {
      stream,
      resize: (s) => stream.resize(s),
      close: () => session.end('closed-local'),
    }
    return { kind: 'shell', shell }
  }
}
