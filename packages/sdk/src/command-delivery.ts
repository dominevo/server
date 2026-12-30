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
 *  - in a message the hub refused for its size (close code 1009) did not run, and
 *    is rejected with {@link MessageTooLargeError} when it is certain that it was
 *    in that message. Otherwise it stays unknown, see {@link SocketMessages}.
 *
 * The abort signal of the call follows the same line: before the write it takes
 * the command back, after it the caller only stops waiting.
 *
 * Queries and subscriptions pass through untouched.
 *
 * WHICH WIRE MESSAGE IS WHICH COMMAND. The id on the wire is the socket client's
 * to choose and need not be the operation's id: some releases number messages
 * with a counter of their own. So no id is assumed. Each command's input is
 * serialized into an object made for it alone, the socket client keeps that
 * object in the message it writes (and writes again), and the encoder finds the
 * command by it; the wire id is then read off the message. A command's message
 * that cannot be recognised this way is written once, and from then on no
 * command that was waiting is reported as not sent: its outcome is unknown.
 */
import {
  jsonEncoder,
  TRPCClientError,
  wsLink,
  type Operation,
  type TRPCLink,
  type TRPCWebSocketClient,
  type WebSocketClientOptions,
} from '@trpc/client'
import { observable } from '@trpc/server/observable'
import superjson from 'superjson'
import type { BackendAppRouter } from './backend-router.js'

/** How long a command may wait for a socket before it is given up. */
export const DEFAULT_COMMAND_SEND_LIMIT_MS = 5_000

/** `code` of {@link HubNotConnectedError}. */
export const HUB_NOT_CONNECTED = 'HUB_NOT_CONNECTED'
/** `code` of {@link CommandOutcomeUnknownError}. */
export const COMMAND_OUTCOME_UNKNOWN = 'COMMAND_OUTCOME_UNKNOWN'

/** `code` of {@link MessageTooLargeError}. */
export const MESSAGE_TOO_LARGE = 'MESSAGE_TOO_LARGE'

/** WebSocket close code: a message was larger than the receiver takes (RFC 6455, 7.4.1). */
const TOO_LARGE_CLOSE = 1009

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

/**
 * The command was in a message larger than the hub, or something on the way to
 * it, takes. It did not run, and the same command will be refused again.
 */
export class MessageTooLargeError extends TRPCClientError<BackendAppRouter> {
  readonly code: typeof MESSAGE_TOO_LARGE = MESSAGE_TOO_LARGE

  constructor(cause?: Error) {
    super('The message is too large for the hub: the command did not run.', { cause })
    Object.setPrototypeOf(this, MessageTooLargeError.prototype)
    this.name = 'MessageTooLargeError'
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

/** True when the command was refused for its size, so it did not run. */
export function isMessageTooLargeError(
  error: unknown,
): error is CodedError<typeof MESSAGE_TOO_LARGE> {
  return hasCode(error, MESSAGE_TOO_LARGE)
}

/** One command between the caller and the hub's answer. */
interface Command {
  readonly askedAt: number
  /** How many unrecognised command messages had been written when it was asked. */
  readonly unrecognisedBefore: number
  /** The id its message was written under; null until then. */
  wireId: string | null
  /** `answered` = the hub replied, with a result or its own error. */
  stage: 'queued' | 'written' | 'answered'
  /** The caller has its outcome: its message is never written from here on. */
  settled: boolean
  /** Cancels the send limit. */
  readonly stopWaiting: () => void
  /** Takes the command out of the socket client's queue, then rejects it. */
  readonly giveUp: (error: TRPCClientError<BackendAppRouter>) => void
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function field(value: unknown, key: string): unknown {
  return isObject(value) ? Reflect.get(value, key) : undefined
}

/** One message written to a socket, not known to have been received. */
interface SocketMessage {
  /** UTF-16 units. In UTF-8 it is between this and three times this. */
  readonly length: number
  readonly ids: ReadonlySet<string>
}

const MAX_UTF8_BYTES_PER_UNIT = 3

/**
 * A message under this is never named as the one refused. A client that finds the hub's ANSWER too
 * large can close with the same code, and there the command did run.
 */
const SMALLEST_TOO_LARGE = 1024 * 1024

/**
 * The messages of the current socket the hub has not been heard to receive, oldest first.
 *
 * A socket carries messages in order and is closed at the first one that is too large. So the
 * LARGEST message without an answer did not run: it is the one refused, or it is larger still and
 * came after it. Of the others nothing is known: one written before may have run.
 */
class SocketMessages {
  private socket: unknown = null
  private messages: readonly SocketMessage[] = []

  written(socket: unknown, message: SocketMessage): void {
    this.messages = [...(socket === this.socket ? this.messages : []), message]
    this.socket = socket
  }

  /** An answer to `id`: that message was received, and all before it. */
  answered(id: string): void {
    const at = this.messages.findIndex((message) => message.ids.has(id))
    if (at !== -1) this.messages = this.messages.slice(at + 1)
  }

  /** Whether the close `cause` proves that the command `id` was in a message refused for its size. */
  refusedForSize(id: string, cause: unknown): boolean {
    if (field(cause, 'code') !== TOO_LARGE_CLOSE) return false
    // A replaced socket can report its close after the new one has written.
    if (this.socket === null || field(cause, 'target') !== this.socket) return false
    const own = this.messages.find((message) => message.ids.has(id))
    if (own === undefined || own.length < SMALLEST_TOO_LARGE) return false
    return this.messages.every(
      (other) => other === own || own.length >= other.length * MAX_UTF8_BYTES_PER_UNIT,
    )
  }
}

/** The ids in what the socket client writes: one message, or a list of them. */
function idsOf(messages: readonly unknown[]): ReadonlySet<string> {
  return new Set(messages.map((message) => String(field(message, 'id'))))
}

/**
 * Follows the commands of ONE socket client. The socket client offers no "is it
 * written yet?", but it encodes a message exactly when it writes it, so the
 * encoder is where a command becomes written, and the last point where one that
 * must not go out can be held back.
 */
export class CommandDelivery {
  /** By the serialized input of its message, see the header. */
  private readonly commands = new WeakMap<object, Command>()
  /** The written commands still waiting, by the id each went out under. */
  private readonly written = new Map<string, Command>()
  private readonly unrecognised = new WeakSet<object>()
  private unrecognisedWritten = 0
  private readonly messages = new SocketMessages()

  /** `currentSocket` is the socket the client writes to while it encodes. */
  constructor(
    private readonly sendLimitMs: number,
    private readonly currentSocket: () => unknown,
  ) {}

  /** Give this to `createWSClient` as its encoder. */
  readonly encoder: SocketEncoder = {
    encode: (data) => this.encodeAllowed(data),
    decode: (data) => {
      const message: unknown = jsonEncoder.decode(data)
      this.noteAnswer(message)
      return message
    },
  }

  /** The terminating link over `client`, in place of its `wsLink`. */
  link(client: TRPCWebSocketClient): TRPCLink<BackendAppRouter> {
    return (runtime) => {
      const plain = wsLink<BackendAppRouter>({ client, transformer: superjson })(runtime)
      return (opts) =>
        opts.op.type === 'mutation'
          ? this.deliver(opts.op, (command) => this.commandLink(client, command)(runtime)(opts))
          : plain(opts)
    }
  }

  /** A `wsLink` for one command, whose serialized input is that command's mark. */
  private commandLink(client: TRPCWebSocketClient, command: Command): TRPCLink<BackendAppRouter> {
    return wsLink<BackendAppRouter>({
      client,
      transformer: {
        input: {
          serialize: (value: Parameters<typeof superjson.serialize>[0]) => {
            // A copy, so that no two commands can ever share the object.
            const serialized = { ...superjson.serialize(value) }
            this.commands.set(serialized, command)
            return serialized
          },
          deserialize: superjson.deserialize,
        },
        output: superjson,
      },
    })
  }

  private deliver(op: Operation, send: (command: Command) => LinkResult): LinkResult {
    return observable((observer) => {
      const signal = op.signal
      if (signal?.aborted === true) {
        observer.error(new HubNotConnectedError(abortCause(signal)))
        return () => undefined
      }
      let dequeue = (): void => undefined

      const timer = setTimeout(() => command.giveUp(this.notWritten(command)), this.sendLimitMs)
      const finish = (): void => {
        command.settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        if (command.wireId !== null) this.written.delete(command.wireId)
      }
      const command: Command = {
        askedAt: Date.now(),
        unrecognisedBefore: this.unrecognisedWritten,
        wireId: null,
        settled: false,
        stage: 'queued',
        stopWaiting: () => clearTimeout(timer),
        giveUp: (error) => {
          if (command.settled) return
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
            ? this.notWritten(command, cause)
            : new CommandOutcomeUnknownError(cause),
        )
      }
      signal?.addEventListener('abort', onAbort)

      const upstream = send(command).subscribe({
        next: (value) => {
          if (!command.settled) observer.next(value)
        },
        error: (error) => {
          if (command.settled) return
          finish()
          observer.error(this.connectionErrorOf(command, error))
        },
        complete: () => {
          if (command.settled) return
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
    const length = typeof encoded === 'string' ? encoded.length : 0
    this.messages.written(this.currentSocket(), { length, ids: idsOf(allowed) })
    return encoded
  }

  private commandOf(message: unknown): Command | undefined {
    const input = field(field(message, 'params'), 'input')
    return isObject(input) ? this.commands.get(input) : undefined
  }

  /** A command that may not go out is given up here, where it is held back. */
  private mayBeWritten(message: unknown): boolean {
    if (field(message, 'method') !== 'mutation') return true
    const command = this.commandOf(message)
    // Unrecognised, it goes out, but not a second time.
    if (command === undefined) return !(isObject(message) && this.unrecognised.has(message))
    if (command.settled) return false
    if (command.stage !== 'queued') {
      // The socket client is replaying it on a new socket.
      command.giveUp(new CommandOutcomeUnknownError())
      return false
    }
    // The timer alone is not enough: it stands still while the app is suspended.
    if (Date.now() - command.askedAt >= this.sendLimitMs) {
      command.giveUp(this.notWritten(command))
      return false
    }
    return true
  }

  private markWritten(message: unknown): void {
    if (field(message, 'method') !== 'mutation') return
    const command = this.commandOf(message)
    if (command === undefined) {
      if (isObject(message)) this.unrecognised.add(message)
      this.unrecognisedWritten += 1
      return
    }
    const wireId = String(field(message, 'id'))
    command.stage = 'written'
    command.wireId = wireId
    this.written.set(wireId, command)
    command.stopWaiting()
  }

  private noteAnswer(message: unknown): void {
    if (field(message, 'result') === undefined && field(message, 'error') === undefined) return
    const id = String(field(message, 'id'))
    this.messages.answered(id)
    const command = this.written.get(id)
    if (command !== undefined) command.stage = 'answered'
  }

  /**
   * What to say of a command that was not seen being written. "Not sent" needs
   * proof: an unrecognised message written since it was asked may have been it.
   */
  private notWritten(command: Command, cause?: Error): TRPCClientError<BackendAppRouter> {
    return this.unrecognisedWritten > command.unrecognisedBefore
      ? new CommandOutcomeUnknownError(cause)
      : new HubNotConnectedError(cause)
  }

  /** What the caller of `command` is told when the link below failed with `error`. */
  private connectionErrorOf(
    command: Command,
    error: TRPCClientError<BackendAppRouter>,
  ): TRPCClientError<BackendAppRouter> {
    switch (command.stage) {
      case 'answered':
        return error
      case 'written':
        return command.wireId !== null && this.messages.refusedForSize(command.wireId, error.cause)
          ? new MessageTooLargeError(error.cause)
          : new CommandOutcomeUnknownError(error.cause)
      case 'queued':
        return this.notWritten(command, error.cause)
    }
  }
}

/** Why the caller aborted, when it gave an error as the reason. */
function abortCause(signal: AbortSignal): Error | undefined {
  const reason: unknown = signal.reason
  return reason instanceof Error ? reason : undefined
}
