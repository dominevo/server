import type { Readable } from 'node:stream'

/**
 * How long, and how much, a body nobody wants is still taken from its writer. Each limit is one
 * way a refused upload could otherwise hold a connection: by sending nothing, by sending slowly
 * for ever, or by sending without end.
 */
export interface DiscardLimits {
  /** The longest silence: no byte taken for this long ends the discard. */
  readonly idleMs: number
  /** The longest discard, however steadily the bytes arrive. */
  readonly maxMs: number
  /** The most bytes discarded, however fast they arrive. */
  readonly maxBytes: number
}

/**
 * Why a discard stopped. `ended`: the body reached its end, the connection is intact. `closed`:
 * the writer left. `idle`, `time`, `bytes`: a limit was reached and the owner must cut.
 */
export type DiscardExit = 'ended' | 'closed' | 'idle' | 'time' | 'bytes'

export interface DiscardOutcome {
  readonly exit: DiscardExit
  /** Bytes taken and dropped since the discard started. */
  readonly bytes: number
}

/** One armed timer. `restart` counts its delay again from now. */
export interface DiscardTimer {
  readonly cancel: () => void
  readonly restart: () => void
}

/** Arms a timer. A spec passes its own to fire a limit without waiting for it. */
export type StartDiscardTimer = (fire: () => void, ms: number) => DiscardTimer

const startRealTimer: StartDiscardTimer = (fire, ms) => {
  const timer = setTimeout(fire, ms)
  timer.unref()
  return { cancel: () => clearTimeout(timer), restart: () => timer.refresh() }
}

export interface DiscardRequestBodyOptions {
  /** The request whose remaining body is unwanted. */
  readonly stream: Readable
  readonly limits: DiscardLimits
  /** Called exactly once, with why the discard stopped. */
  readonly onExit: (outcome: DiscardOutcome) => void
  readonly startTimer?: StartDiscardTimer
}

/**
 * Take the rest of a request body and drop it, until it ends, its writer leaves, or a limit is
 * reached (planning#1525). An answer written before the body was read is lost if the connection
 * is closed, or simply left unread, while the writer is still sending: the close resets the
 * connection and the reset overtakes the answer; an unread body stalls a writer that only reads
 * once it has sent everything. So the body is always taken to its end, never paused, and the
 * limits are the only thing that stops it early.
 *
 * It only observes and reports: it never destroys the stream. On a limit the caller cuts; on
 * `ended` the connection is clean and may carry the next request. A stream that is piped
 * somewhere keeps its backpressure: the bytes counted are the ones the pipe let through, and a
 * destination that stops taking them shows here as silence.
 */
export function discardRequestBody(options: DiscardRequestBodyOptions): void {
  const { stream, limits, onExit } = options
  if (stream.readableEnded) return onExit({ exit: 'ended', bytes: 0 })
  if (stream.destroyed) return onExit({ exit: 'closed', bytes: 0 })
  const startTimer = options.startTimer ?? startRealTimer
  let bytes = 0
  let done = false
  const exit = (why: DiscardExit): void => {
    if (done) return
    done = true
    idle.cancel()
    total.cancel()
    stream.off('data', onData)
    stream.off('end', onEnd)
    stream.off('close', onClose)
    onExit({ exit: why, bytes })
  }
  const onData = (chunk: Buffer | string): void => {
    bytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
    if (bytes > limits.maxBytes) return exit('bytes')
    idle.restart()
  }
  const onEnd = (): void => exit('ended')
  const onClose = (): void => exit('closed')
  const idle = startTimer(() => exit('idle'), limits.idleMs)
  const total = startTimer(() => exit('time'), limits.maxMs)
  stream.on('end', onEnd)
  stream.on('close', onClose)
  // Attached last: on a stream nobody reads yet, this is what starts it flowing.
  stream.on('data', onData)
}
