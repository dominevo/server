/**
 * A real tRPC WebSocket server on a loopback port, with the few procedures the
 * command-delivery spec calls, that can go away and come back on the SAME port.
 *
 * Real on purpose: what is under test is which commands the hub EXECUTES, and
 * that is decided between tRPC's client queue and a real socket. A fake socket
 * would answer the question with its own assumptions.
 */
import { createServer, type Server, type Socket, connect } from 'node:net'
import { initTRPC } from '@trpc/server'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import superjson from 'superjson'
import { WebSocketServer } from 'ws'
import { z } from 'zod'

const HOST = '127.0.0.1'

/** A promise the test settles. */
export interface Gate {
  readonly opened: Promise<void>
  open(): void
}

export function gate(): Gate {
  let open = (): void => undefined
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open: () => open() }
}

function listeningPort(server: Server): number {
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('not listening on TCP')
  return address.port
}

/** A port nothing listens on right now. */
export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, HOST, resolve))
  const port = listeningPort(server)
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

export class LocalHub {
  /** Every `unlock` the hub EXECUTED, across restarts. */
  readonly unlocked: number[] = []
  /** Every `auth.me` the hub executed. */
  queries = 0
  /** Live `live.onEvent` subscriptions opened, across restarts. */
  subscriptions = 0
  /** Every socket the hub accepted, across restarts. */
  connections = 0
  /** When true, a socket is closed as soon as it is accepted. */
  closesOnArrival = false
  /** When set, `unlock` runs (it is counted) but answers only once this opens. */
  answerGate: Gate | null = null
  /** With `answerGate` set, this many of the first commands still answer at once. */
  answersAtOnce = 0
  /** Every `auth.logout` the hub executed. */
  logouts = 0
  /** When set, `unlock` runs and then fails with this message. */
  refusal: string | null = null
  /** The largest message the hub takes; a larger one closes the socket with 1009. */
  maxMessageBytes: number | undefined = undefined

  private running: {
    readonly wss: WebSocketServer
    readonly askReconnect: () => void
  } | null = null

  constructor(readonly port: number) {}

  get url(): string {
    return `http://${HOST}:${this.port}`
  }

  private router() {
    const t = initTRPC.create({ transformer: superjson })
    return t.router({
      auth: t.router({
        me: t.procedure.query(() => {
          this.queries += 1
          return { id: 'u1', username: 'tester', isAdmin: true }
        }),
        logout: t.procedure.mutation(async () => {
          this.logouts += 1
          await this.holdAnswer()
        }),
      }),
      live: t.router({
        onEvent: t.procedure
          .input(z.object({ category: z.string() }))
          .subscription(async function* (this: void, { signal }) {
            yield { category: 'hello' }
            await new Promise<void>((resolve) => {
              signal?.addEventListener('abort', () => resolve())
            })
          }),
      }),
      lockControl: t.router({
        unlock: t.procedure
          .input(z.object({ deviceId: z.number() }))
          .mutation(async ({ input }) => {
            this.unlocked.push(input.deviceId)
            if (this.refusal !== null) throw new Error(this.refusal)
            await this.holdAnswer()
          }),
      }),
    })
  }

  private async holdAnswer(): Promise<void> {
    if (this.answersAtOnce > 0) {
      this.answersAtOnce -= 1
      return
    }
    await this.answerGate?.opened
  }

  async start(): Promise<void> {
    const wss = new WebSocketServer({
      host: HOST,
      port: this.port,
      maxPayload: this.maxMessageBytes,
    })
    wss.on('connection', (socket) => {
      this.connections += 1
      if (this.closesOnArrival) socket.close()
      socket.on('message', (raw) => {
        if (String(raw).includes('live.onEvent')) this.subscriptions += 1
      })
    })
    const handler = applyWSSHandler({ wss, router: this.router() })
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', resolve)
      wss.once('error', reject)
    })
    this.running = { wss, askReconnect: () => handler.broadcastReconnectNotification() }
  }

  /**
   * The hub goes away and nothing listens any more. Every socket is cut, or
   * closed politely with `closeCode`.
   */
  async stop(closeCode?: number): Promise<void> {
    const running = this.running
    if (running === null) return
    this.running = null
    for (const client of running.wss.clients) {
      if (closeCode === undefined) client.terminate()
      else client.close(closeCode)
    }
    await new Promise<void>((resolve) => running.wss.close(() => resolve()))
  }

  /** The tRPC `reconnect` notification: the client opens a new socket by itself. */
  askReconnect(): void {
    this.running?.askReconnect()
  }
}

/**
 * A TCP relay whose EXISTING connections can be frozen: they stay open and carry
 * nothing, in either direction — a phone that changed network. New ones pass.
 */
export class FreezableRelay {
  private server: Server | null = null
  private readonly pairs = new Set<readonly [Socket, Socket]>()
  accepted = 0

  constructor(private readonly targetPort: number) {}

  async start(): Promise<string> {
    const server = createServer((client) => {
      this.accepted += 1
      const upstream = connect(this.targetPort, HOST)
      const pair: readonly [Socket, Socket] = [client, upstream]
      this.pairs.add(pair)
      client.pipe(upstream)
      upstream.pipe(client)
      for (const socket of pair) socket.on('error', () => socket.destroy())
    })
    this.server = server
    await new Promise<void>((resolve) => server.listen(0, HOST, resolve))
    return `http://${HOST}:${listeningPort(server)}`
  }

  freeze(): void {
    for (const [client, upstream] of this.pairs) {
      client.unpipe(upstream)
      upstream.unpipe(client)
      client.pause()
      upstream.pause()
    }
  }

  async stop(): Promise<void> {
    for (const pair of this.pairs) for (const socket of pair) socket.destroy()
    const server = this.server
    if (server === null) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}
