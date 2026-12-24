/**
 * When a command (a tRPC mutation) may still be written to the hub's socket,
 * and what its caller is told when it was not, or when nobody can know.
 *
 * tRPC's socket client keeps every request it cannot send and flushes them when
 * the socket returns, with no time limit; and on a reconnect it writes again
 * every request still waiting for an answer. Both are right for a query and
 * wrong for "unlock the door" (D1248). So a command:
 *
 *  - not written within the limit is taken out of the queue and rejected with
 *    {@link HubNotConnectedError}; it never runs afterwards;
 *  - once written is never written again. If its socket goes before the answer,
 *    it is rejected with {@link CommandOutcomeUnknownError}. A network that
 *    drops silently leaves the socket looking open for up to ~16 s: what is
 *    written then may still reach the hub when the path heals (D1248, open gap).
 *
 *
 * The abort signal of the call follows the same line: before the write it takes
 * the command back, after it the caller only stops waiting.
 *
 * Queries and subscriptions pass through untouched.
 */
import {
  jsonEncoder,
  TRPCClientError,
  type Operation,
  type TRPCLink,
  type WebSocketClientOptions,
} from '@trpc/client'
import { observable } from '@trpc/server/observable'
import type { BackendAppRouter } from './backend-router.js'

/** How long a command may wait for a socket before it is given up. */
export const DEFAULT_COMMAND_SEND_LIMIT_MS = 5_000

/** `code` of {@link HubNotConnectedError}. */
export const HUB_NOT_CONNECTED = 'HUB_NOT_CONNECTED'
/** `code` of {@link CommandOutcomeUnknownError}. */
export const COMMAND_OUTCOME_UNKNOWN = 'COMMAND_OUTCOME_UNKNOWN'

type SocketEncoder = NonNullable<WebSocketClientOptions['experimental_encoder']>
/** What a tRPC link returns for one request. */
type LinkResult = ReturnType<ReturnType<TRPCLink<BackendAppRouter>>>

/** The command was NOT sent and never will be: asking again is safe. */
export class HubNotConnectedError extends TRPCClientError<BackendAppRouter> {
  readonly code: typeof HUB_NOT_CONNECTED = HUB_NOT_CONNECTED

  constructor(cause?: Error) {
    super('The hub is not connected: the command was not sent.', { cause })
    // The parent constructor pins its own prototype and name.
    Object.setPrototypeOf(this, HubNotConnectedError.prototype)
    this.name = 'HubNotConnectedError'
  }
}

/**
 * The command was sent and the connection dropped before the hub answered: it
 * may or may not have run. Read the device's state before asking again.
 */
export class CommandOutcomeUnknownError extends TRPCClientError<BackendAppRouter> {
  readonly code: typeof COMMAND_OUTCOME_UNKNOWN = COMMAND_OUTCOME_UNKNOWN

  constructor(cause?: Error) {
    super('The connection dropped before the hub answered: the command may or may not have run.', {
      cause,
    })
    Object.setPrototypeOf(this, CommandOutcomeUnknownError.prototype)
    this.name = 'CommandOutcomeUnknownError'
  }
}

/** An error carrying one of this module's codes. */
export interface CodedError<TCode extends string> extends Error {
  readonly code: TCode
}

// Matched on `code`, not `instanceof`: an app can hold two copies of the SDK.
function hasCode<TCode extends string>(error: unknown, code: TCode): error is CodedError<TCode> {
  return error instanceof Error && 'code' in error && error.code === code
}

/** True when the command was never sent, so it did not run and never will. */
export function isHubNotConnectedError(
  error: unknown,
): error is CodedError<typeof HUB_NOT_CONNECTED> {
  return hasCode(error, HUB_NOT_CONNECTED)
}

/** True when the command was sent and nobody can say whether it ran. */
export function isCommandOutcomeUnknownError(
  error: unknown,
): error is CodedError<typeof COMMAND_OUTCOME_UNKNOWN> {
  return hasCode(error, COMMAND_OUTCOME_UNKNOWN)
}

/** One command between the caller and the hub's answer. */
interface Command {
  readonly askedAt: number
  /** `answered` = the hub replied, with a result or its own error. */
  stage: 'queued' | 'written' | 'answered'
  /** Cancels the send limit. */
  readonly stopWaiting: () => void
  /** Takes the command out of the socket client's queue, then rejects it. */
  readonly giveUp: (error: TRPCClientError<BackendAppRouter>) => void
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

/**
 * Follows the commands of ONE socket client. The socket client offers no "is it
 * written yet?", but it encodes a message exactly when it writes it, so the
 * encoder is where a command becomes written, and the last point where one that
 * must not go out can be held back.
 */
export class CommandDelivery {
  private readonly commands = new Map<string, Command>()

  constructor(private readonly sendLimitMs: number) {}

  /** Give this to `createWSClient` as its encoder. */
  readonly encoder: SocketEncoder = {
    encode: (data) => this.encodeAllowed(data),
    decode: (data) => {
      const message: unknown = jsonEncoder.decode(data)
      this.noteAnswer(message)
      return message
    },
  }

  /** Goes right before the `wsLink` of the same socket client. */
  readonly link: TRPCLink<BackendAppRouter> =
    () =>
    ({ op, next }) =>
      op.type === 'mutation' ? this.deliver(op, () => next(op)) : next(op)

  private deliver(op: Operation, send: () => LinkResult): LinkResult {
    return observable((observer) => {
      const signal = op.signal
      if (signal?.aborted === true) {
        observer.error(new HubNotConnectedError(abortCause(signal)))
        return () => undefined
      }
      const id = String(op.id)
      let settled = false
      let dequeue = (): void => undefined

      const timer = setTimeout(() => command.giveUp(new HubNotConnectedError()), this.sendLimitMs)
      const finish = (): void => {
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        if (this.commands.get(id) === command) this.commands.delete(id)
      }
      const command: Command = {
        askedAt: Date.now(),
        stage: 'queued',
        stopWaiting: () => clearTimeout(timer),
        giveUp: (error) => {
          if (settled) return
          finish()
          dequeue()
          observer.error(error)
        },
      }
      // The socket client does not look at the signal. `finish` takes this
      // listener away, so an abort after the answer never gets here.
      const onAbort = (): void => {
        const cause = signal ? abortCause(signal) : undefined
        command.giveUp(
          command.stage === 'queued'
            ? new HubNotConnectedError(cause)
            : new CommandOutcomeUnknownError(cause),
        )
      }
      this.commands.set(id, command)
      signal?.addEventListener('abort', onAbort)

      const upstream = send().subscribe({
        next: (value) => {
          if (!settled) observer.next(value)
        },
        error: (error) => {
          if (settled) return
          finish()
          observer.error(connectionErrorOf(command, error))
        },
        complete: () => {
          if (settled) return
          finish()
          observer.complete()
        },
      })
      dequeue = () => upstream.unsubscribe()

      return () => {
        finish()
        dequeue()
      }
    })
  }

  private encodeAllowed(data: unknown): ReturnType<SocketEncoder['encode']> {
    const batch: readonly unknown[] = Array.isArray(data) ? data : [data]
    const allowed = batch.filter((message) => this.mayBeWritten(message))
    // An empty batch is a frame the hub reads as "no messages".
    const encoded = jsonEncoder.encode(allowed.length === batch.length ? data : allowed)
    for (const message of allowed) this.markWritten(message)
    return encoded
  }

  private commandOf(message: unknown): Command | undefined {
    if (field(message, 'method') !== 'mutation') return undefined
    return this.commands.get(String(field(message, 'id')))
  }

  /** A command that may not go out is given up here, where it is held back. */
  private mayBeWritten(message: unknown): boolean {
    const command = this.commandOf(message)
    if (command === undefined) return true
    if (command.stage !== 'queued') {
      // The socket client is replaying it on a new socket.
      command.giveUp(new CommandOutcomeUnknownError())
      return false
    }
    // The timer alone is not enough: it stands still while the app is suspended.
    if (Date.now() - command.askedAt >= this.sendLimitMs) {
      command.giveUp(new HubNotConnectedError())
      return false
    }
    return true
  }

  private markWritten(message: unknown): void {
    const command = this.commandOf(message)
    if (command === undefined) return
    command.stage = 'written'
    command.stopWaiting()
  }

  private noteAnswer(message: unknown): void {
    if (field(message, 'result') === undefined && field(message, 'error') === undefined) return
    const command = this.commands.get(String(field(message, 'id')))
    if (command !== undefined) command.stage = 'answered'
  }
}

/** Why the caller aborted, when it gave an error as the reason. */
function abortCause(signal: AbortSignal): Error | undefined {
  const reason: unknown = signal.reason
  return reason instanceof Error ? reason : undefined
}

/** What the caller of `command` is told when the link below failed with `error`. */
function connectionErrorOf(
  command: Command,
  error: TRPCClientError<BackendAppRouter>,
): TRPCClientError<BackendAppRouter> {
  switch (command.stage) {
    case 'answered':
      return error
    case 'written':
      return new CommandOutcomeUnknownError(error.cause)
    case 'queued':
      return new HubNotConnectedError(error.cause)
  }
}
