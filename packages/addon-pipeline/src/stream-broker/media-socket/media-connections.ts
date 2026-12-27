import type { RawData, WebSocket } from 'ws'
import type { HubConnectionEnd, IScopedLogger, MediaByeReason, MediaReach } from '@dominevo/types'
import { type LiveOpener, MediaSession, NotRewrittenLog } from '../media-session/index.js'
import {
  type MediaSocketSettings,
  SOCKET_MESSAGES_AT_ONCE,
  SOCKET_MESSAGES_PER_SECOND,
} from './limits.js'
import { CameraPlaces, createReachGate } from './reach-gate.js'
import { WebSocketCarrier } from './web-socket-carrier.js'

/** Who opened a connection, as the hub wrote it. */
export interface MediaConnectionCaller {
  readonly connectionId: string
  readonly userId: string
  readonly username: string | null
  readonly reach: MediaReach
}

export interface MediaConnectionsDeps {
  readonly settings: () => MediaSocketSettings
  readonly logger: IScopedLogger
  /** The opener of one connection: it names who is asking. */
  readonly openerFor: (caller: MediaConnectionCaller) => LiveOpener
}

export type NoPlace = 'person' | 'hub'

const STOPPED = ['hub-stopping', 'the hub stops'] as const

interface Connection {
  readonly caller: MediaConnectionCaller
  /** `null` until the handshake is done. */
  session: MediaSession | null
}

/** So many messages at once, then so many a second. */
class MessageBudget {
  private left = SOCKET_MESSAGES_AT_ONCE
  private at = performance.now()

  take(): boolean {
    const now = performance.now()
    const earned = ((now - this.at) / 1000) * SOCKET_MESSAGES_PER_SECOND
    this.left = Math.min(SOCKET_MESSAGES_AT_ONCE, this.left + earned)
    this.at = now
    if (this.left < 1) return false
    this.left -= 1
    return true
  }
}

function bytesOf(data: RawData): Buffer {
  if (Array.isArray(data)) return Buffer.concat(data)
  return data instanceof ArrayBuffer ? Buffer.from(data) : data
}

/** Every open connection of the media socket plane, and the places they take. */
export class MediaConnections {
  private readonly open = new Map<string, Connection>()
  private readonly places: CameraPlaces
  private stopped = false
  private readonly notRewritten: NotRewrittenLog

  constructor(private readonly deps: MediaConnectionsDeps) {
    this.places = new CameraPlaces(() => deps.settings().streamsPerCamera)
    this.notRewritten = new NotRewrittenLog(deps.logger)
  }

  get size(): number {
    return this.open.size
  }

  /**
   * Takes a place for a connection, before its handshake. `null` when it has one. The newest is
   * refused, never an older one ended.
   */
  reserve(caller: MediaConnectionCaller): NoPlace | null {
    const { connectionsPerHub, connectionsPerPerson } = this.deps.settings()
    if (this.open.size >= connectionsPerHub) return 'hub'
    const own = [...this.open.values()].filter((c) => c.caller.userId === caller.userId)
    if (own.length >= connectionsPerPerson) return 'person'
    this.open.set(caller.connectionId, { caller, session: null })
    return null
  }

  /** Its socket is closed: the place is free. */
  free(connectionId: string): void {
    this.open.delete(connectionId)
  }

  /** The handshake is done: a session speaks on the socket from here. */
  start(caller: MediaConnectionCaller, ws: WebSocket): void {
    const connection = this.open.get(caller.connectionId)
    if (connection === undefined) return ws.terminate()
    const budget = new MessageBudget()
    const { logger, settings, openerFor } = this.deps
    const carrier = new WebSocketCarrier(ws, {
      confirmed: (total) => connection.session?.confirmed(total),
      lost: (detail) => connection.session?.carrierLost(detail),
    })
    const session = new MediaSession({
      carrier,
      limits: { streams: settings().streamsPerConnection },
      gate: createReachGate(caller.reach, this.places, caller.userId),
      live: openerFor(caller),
      logger,
      notRewritten: this.notRewritten,
    })
    connection.session = session
    const tooMany = (): boolean => {
      if (budget.take()) return false
      session.close('protocol-error', 'too many messages')
      return true
    }
    ws.on('ping', () => void tooMany())
    ws.on('message', (data: RawData, binary: boolean) => {
      if (tooMany()) return
      if (binary) session.receiveBinary(bytesOf(data))
      else session.receiveText(bytesOf(data).toString('utf8'))
    })
    if (this.stopped) session.close(...STOPPED)
  }

  /** Ends every connection, and every one that is let in from now on. */
  stop(): void {
    this.stopped = true
    this.endAll(...STOPPED)
  }

  /** The hub ends one connection. `false` when there is none, or it does not speak yet. */
  end(connectionId: string, reason: HubConnectionEnd): boolean {
    const session = this.open.get(connectionId)?.session
    if (session === undefined || session === null) return false
    session.close(reason, 'ended by the hub')
    return true
  }

  endAll(reason: MediaByeReason, detail: string): void {
    for (const { session } of [...this.open.values()]) session?.close(reason, detail)
  }

  /** One entry per stream that shows a camera: each is a person watching. */
  watchedCameras(): readonly number[] {
    return [...this.open.values()].flatMap(({ session }) => session?.cameras ?? [])
  }
}
