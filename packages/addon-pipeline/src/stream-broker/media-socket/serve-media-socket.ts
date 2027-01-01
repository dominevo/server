/**
 * The media plane of the live and playback protocol (planning#1368, D1292): one connection per person
 * and hub, many cameras on it. It is a web socket, or a data channel where the address has no TLS
 * (D1310, `media-channel/`): both take their place here and speak to the same session.
 *
 * The hub admits the upgrade (TLS only, origin, ticket or credential) and writes who it is and which
 * cameras they may watch. This plane takes a place for the connection, does the handshake and gives
 * the socket to a {@link MediaSession}, whose every `open` is judged against that stamp. It is always
 * offered. Which protocol a player takes when the person chose none is the hub's word
 * (`liveProtocolDefault`): `GET ?default=1` answers it and `welcome` repeats it.
 */
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  type AddonDataPlane,
  callerCredentialKeyOf,
  dataPlaneCallerOf,
  type IEventBus,
  type IScopedLogger,
  LIVE_PROTOCOL_DEFAULT_QUERY,
  type LiveProtocolDefault,
  MEDIA_SOCKET_ROUTE,
  MEDIA_SUBPROTOCOL,
  mediaConnectionStampOf,
  SOUND_CONNECTION_QUERY,
} from '@dominevo/types'
import { WebSocketServer } from 'ws'
import { sessionViewerCounts, type ViewerCounts } from '../live-viewers.js'
import { type ChannelDoorDeps, createChannelDoor } from '../media-channel/channel-door.js'
import { ownAddresses } from '../media-channel/own-addresses.js'
import { ClipPlaces, ConnectionClips } from '../media-clips/index.js'
import { runHubTest } from '../media-diagnostics/hub-test.js'
import type { LiveProtocolDiagnostics } from '../media-diagnostics/session-book.js'
import { ConnectionRecordings, MemoryWindows } from '../media-recorded/index.js'
import { busValueSources } from '../media-session/index.js'
import type { ClipAccess } from '../recorded/clip-access.js'
import type { RecordedAccess } from '../recorded/recorded-reading.js'
import { createTalkDesk, type TalkForStreams } from '../talk/talk-desk.js'
import { loadWerift } from '../webrtc/session.js'
import { type MediaSocketSettings, SOCKET_MESSAGE_MAX_BYTES } from './limits.js'
import { createLiveOpener } from './live-opener.js'
import type { MediaLiveSources } from './live-sources.js'
import { type MediaConnectionCaller, MediaConnections } from './media-connections.js'
import { WebSocketCarrier } from './web-socket-carrier.js'

export interface MediaSocketManagerPort {
  mediaLiveSources(): MediaLiveSources
  setSessionViewerCounts(plane: string, counts: (() => ViewerCounts) | null): void
}

/** How this host reads recordings. */
export interface MediaRecordings {
  readonly access: RecordedAccess
  readonly ffmpegPath: () => string | null
}

/** How this host reaches the clips that providers keep. */
export interface MediaClips {
  readonly access: ClipAccess
  readonly ffmpegPath: () => string | null
}

export interface ServeMediaSocketInput {
  readonly logger: IScopedLogger
  readonly dataPlane: Pick<AddonDataPlane, 'serve'> | undefined
  readonly manager: MediaSocketManagerPort
  /** Read for every connection: a changed setting holds for the next one. */
  readonly settings: () => MediaSocketSettings
  /** The hub's word as it is now, from memory. */
  readonly liveProtocolDefault: () => LiveProtocolDefault
  /** Absent: a stream shows live pictures only. */
  readonly recordings?: MediaRecordings
  /** Absent: a stream starts in no clip. */
  readonly clips?: MediaClips
  /** The talk plane beside this one. Absent: nobody talks here. */
  readonly talk?: TalkForStreams
  /**
   * Where the values of cameras are told. Subscribed to only while a live stream of this plane has
   * begun a run (planning#1769).
   */
  readonly eventBus: Pick<IEventBus, 'subscribe'>
  /** What a data channel is made with. Absent: the WebRTC stack and the addresses of this host. */
  readonly channel?: Pick<ChannelDoorDeps, 'werift' | 'addresses'>
}

export interface MediaSocketServed extends LiveProtocolDiagnostics {
  dispose(): Promise<void>
}

const VIEWER_PLANE = 'ws-live'

type Refusal = readonly [status: string, reason: string]

const asksTheWord = (req: IncomingMessage): boolean =>
  new URL(req.url ?? '/', 'http://plane.invalid').searchParams.get(LIVE_PROTOCOL_DEFAULT_QUERY) ===
  '1'

const SOUND_ALONE = { soundAlone: true } as const

const asksForSound = (req: IncomingMessage): boolean =>
  new URL(req.url ?? '/', 'http://plane.invalid').searchParams.get(SOUND_CONNECTION_QUERY) === '1'

const offersProtocol = (req: IncomingMessage): boolean =>
  (req.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .some((name) => name.trim() === MEDIA_SUBPROTOCOL)

function callerOf(req: IncomingMessage): MediaConnectionCaller | null {
  const caller = dataPlaneCallerOf(req)
  const stamp = mediaConnectionStampOf(req)
  const credentialKey = callerCredentialKeyOf(req)
  if (caller.kind !== 'person' || stamp === null) return null
  const { userId, username } = caller
  return { ...stamp, userId, credentialKey, username, ...(asksForSound(req) ? SOUND_ALONE : {}) }
}

function refuse(logger: IScopedLogger, socket: Duplex, [status, reason]: Refusal): void {
  logger.info('media socket refused', { meta: { status, reason } })
  const body = JSON.stringify({ reason })
  socket.end(
    `HTTP/1.1 ${status}\r\nConnection: close\r\nCache-Control: no-store\r\n` +
      `Content-Type: application/json\r\nContent-Length: ${String(Buffer.byteLength(body))}\r\n\r\n${body}`,
  )
}

export async function serveMediaSocket(
  input: ServeMediaSocketInput,
): Promise<MediaSocketServed | null> {
  const { dataPlane, manager, settings, liveProtocolDefault, recordings, clips, talk } = input
  const logger = input.logger.child('media-socket')
  if (dataPlane === undefined) {
    logger.warn('media socket: this host has no data plane, the plane is not served')
    return null
  }
  const windows = new MemoryWindows()
  const places = new ClipPlaces()
  const connections = new MediaConnections({
    settings,
    liveProtocolDefault,
    logger,
    values: busValueSources({ eventBus: input.eventBus, logger }),
    ...(recordings === undefined
      ? {}
      : {
          recordedFor: ({ connectionId, userId }) =>
            new ConnectionRecordings({
              ...{ ...recordings, windows, logger, connectionId, person: userId },
              sources: manager.mediaLiveSources(),
            }),
        }),
    ...(clips === undefined
      ? {}
      : {
          clipsFor: ({ connectionId, userId }) =>
            new ConnectionClips({
              ...{ ...clips, places, logger, connectionId, person: userId },
              sources: manager.mediaLiveSources(),
            }),
        }),
    ...(talk === undefined
      ? {}
      : {
          talkFor: ({ credentialKey, connectionId }) => {
            if (credentialKey !== null) return createTalkDesk(talk, credentialKey, logger)
            logger.info('media connection without talk', {
              meta: { connectionId, reason: 'no credential key' },
            })
            return undefined
          },
        }),
    openerFor: ({ username, connectionId }) =>
      createLiveOpener({
        sources: manager.mediaLiveSources(),
        logger,
        attribution: {
          kind: 'ws-live',
          sessionId: connectionId,
          media: 'video',
          transport: 'passthrough',
          ...(username !== null ? { label: username } : {}),
        },
      }),
  })
  const door = createChannelDoor({
    ...(input.channel ?? { werift: loadWerift, addresses: ownAddresses }),
    connections,
    callerOf,
    logger,
  })
  const server = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload: SOCKET_MESSAGE_MAX_BYTES,
    perMessageDeflate: false,
    // Answered by the carrier, which knows how much waits.
    autoPong: false,
    handleProtocols: () => MEDIA_SUBPROTOCOL,
  })

  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    // Hears a connection that breaks, from the upgrade on.
    socket.on('error', (err: Error) => {
      logger.debug('media socket: the connection broke', { meta: { error: err.message } })
    })
    if (!offersProtocol(req)) return refuse(logger, socket, ['400 Bad Request', 'protocol'])
    const caller = callerOf(req)
    if (caller === null) return refuse(logger, socket, ['403 Forbidden', 'no-caller'])
    const full = connections.reserve(caller)
    if (full !== null) {
      logger.warn('media socket: no place for another connection', {
        meta: { full, userId: caller.userId, connections: connections.size },
      })
      return refuse(logger, socket, ['429 Too Many Requests', 'busy'])
    }
    socket.once('close', () => connections.free(caller.connectionId))
    if (socket.destroyed) return connections.free(caller.connectionId)
    server.handleUpgrade(req, socket, head, (ws) => {
      const carrier = connections.start(caller, (events) => new WebSocketCarrier(ws, events))
      if (carrier === null) ws.terminate()
    })
  }

  try {
    await dataPlane.serve({
      prefix: MEDIA_SOCKET_ROUTE.prefix,
      access: 'viewer',
      // A plain request asks whether the plane is offered, and is answered 204 with no body:
      // installed apps read a 200 there as a hub from before. With `?default=1` it asks the word.
      handler: (req, res) => {
        if (!asksTheWord(req)) return void res.writeHead(204, { 'cache-control': 'no-store' }).end()
        res
          .writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/json' })
          .end(JSON.stringify({ liveProtocolDefault: liveProtocolDefault() }))
      },
      websocket: true,
      upgrade,
      mediaReach: {
        end: (connectionId, reason) => connections.end(connectionId, reason),
        offer: door.offer,
      },
    })
  } catch (err: unknown) {
    logger.warn('media socket: the plane was not served', {
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    return null
  }
  manager.setSessionViewerCounts(VIEWER_PLANE, () =>
    sessionViewerCounts(connections.watchedCameras()),
  )
  return {
    sessions: () => connections.sessions(),
    test: (request) => runHubTest({ connections }, request),
    // Waits for no client: the time to stop is shared by the whole process, and it ends the sockets.
    dispose: async () => {
      manager.setSessionViewerCounts(VIEWER_PLANE, null)
      door.endSetups('the hub stops')
      connections.stop()
    },
  }
}
