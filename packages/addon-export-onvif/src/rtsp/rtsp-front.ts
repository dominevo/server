/**
 * The RTSP endpoint an NVR is handed for one exposed camera. It is a thin relay in front of the
 * broker's profile restreams: requests are forwarded with the URL mapped to the broker's, media
 * flows through unchanged (interleaved TCP), and the front adds two things — authentication, and
 * the ONVIF audio backchannel (a `sendonly` track whose RTP is handed to the camera's intercom).
 */
import { randomBytes } from 'node:crypto'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { formatConsumerUserAgent, type IScopedLogger } from '@dominevo/types'
import type { CameraGateway } from '../camera-bridge.js'
import { Authenticator } from '../onvif/auth.js'
import { MAX_MAPPED_URLS, UrlMap } from './rewrite.js'
import {
  BACKCHANNEL_CONTROL,
  requiresBackchannel,
  TalkRelay,
  withBackchannelTrack,
} from './backchannel.js'
import {
  frame,
  headerOf,
  RtspParseError,
  RtspParser,
  type RtspMessage,
  serialize,
  withHeader,
} from './parser.js'

export interface RtspFrontProfile {
  /** Path segment the NVR asks for: `profile_0`. */
  readonly name: string
  /** The broker restream it relays. */
  readonly upstreamUrl: string
}

export interface RtspFrontConfig {
  readonly deviceId: number
  readonly port: number
  readonly bindHost?: string
  readonly username: string
  readonly password: string
  readonly profiles: readonly RtspFrontProfile[]
  /** The camera has an `intercom` provider: the backchannel may be offered. */
  readonly backchannel: boolean
  readonly silenceMs?: number
  /** A socket silent this long is dropped (client and upstream). */
  readonly idleMs?: number
  /** A peer that has not drained a full write buffer this long is cut. */
  readonly drainMs?: number
  /** The upstream connect gives up after this long. */
  readonly connectMs?: number
}

export interface RtspFrontDeps {
  readonly gateway: CameraGateway
  readonly logger: IScopedLogger
}

export interface RtspFrontHandle {
  readonly port: number
  close(): Promise<void>
}

const DEFAULT_IDLE_MS = 60_000
const DEFAULT_DRAIN_MS = 10_000
const DEFAULT_CONNECT_MS = 5_000

const PUBLIC_METHODS = 'OPTIONS, DESCRIBE, SETUP, PLAY, PAUSE, TEARDOWN, GET_PARAMETER'

interface Target {
  readonly profile: RtspFrontProfile
  /** Upstream base without credentials. */
  readonly upstreamBase: string
  readonly clientBase: string
  readonly rest: string
}

function respond(
  status: string,
  cseq: string | undefined,
  extra: readonly (readonly [string, string])[] = [],
  body = '',
): Buffer {
  const headers: (readonly [string, string])[] = [
    ...(cseq === undefined ? [] : [['CSeq', cseq] as const]),
    ...extra,
  ]
  return serialize({ startLine: `RTSP/1.0 ${status}`, headers, body: Buffer.from(body) })
}

function targetOf(uri: string, profiles: readonly RtspFrontProfile[]): Target | null {
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return null
  }
  const path = url.pathname.replace(/^\//, '')
  for (const profile of profiles) {
    if (path !== profile.name && !path.startsWith(`${profile.name}/`)) continue
    const upstream = new URL(profile.upstreamUrl)
    const upstreamBase = `${upstream.protocol}//${upstream.host}${upstream.pathname.replace(/\/$/, '')}`
    return {
      profile,
      upstreamBase,
      clientBase: `rtsp://${url.host}/${profile.name}`,
      rest: path.slice(profile.name.length) + url.search,
    }
  }
  return null
}

export async function startRtspFront(
  config: RtspFrontConfig,
  deps: RtspFrontDeps,
): Promise<RtspFrontHandle> {
  const auth = new Authenticator({ username: config.username, password: config.password })
  const sockets = new Set<Socket>()
  const { logger, gateway } = deps
  const tags = { deviceId: config.deviceId }
  const idleMs = config.idleMs ?? DEFAULT_IDLE_MS
  const drainMs = config.drainMs ?? DEFAULT_DRAIN_MS
  const connectMs = config.connectMs ?? DEFAULT_CONNECT_MS

  const handleClient = (client: Socket): void => {
    sockets.add(client)
    const parser = new RtspParser()
    const upstreamParser = new RtspParser()
    const relay = new TalkRelay({
      deviceId: config.deviceId,
      gateway,
      logger,
      silenceMs: config.silenceMs,
    })
    const pending: string[] = []
    let upstream: Socket | null = null
    let current: Target | null = null
    let offerBackchannel = false
    let backchannelChannel: number | null = null
    let upstreamSession: string | null = null
    let upstreamSetup = false
    const localSession = randomBytes(6).toString('hex')

    let ended = false
    const close = (reason = 'closed'): void => {
      if (!ended) {
        ended = true
        logger.info('RTSP session ended', { tags, meta: { reason } })
      }
      void relay.end()
      upstream?.destroy()
      client.destroy()
    }
    client.on('close', () => {
      sockets.delete(client)
      close('client closed')
    })
    client.on('error', (err) => close(`client error: ${err.message}`))
    client.setTimeout(idleMs, () => {
      logger.warn('RTSP client idle, dropped', { tags, meta: { idleMs } })
      close('client idle')
    })

    // A write the peer cannot take pauses whoever feeds it and starts a clock: a peer that does
    // not drain in time is cut, never buffered for.
    const write = (target: Socket, source: Socket | null, data: Buffer): void => {
      if (target.destroyed) return
      if (target.write(data)) return
      if (source === null || source.isPaused()) return
      source.pause()
      const timer = setTimeout(() => {
        logger.warn('RTSP peer did not drain, cut', { tags, meta: { drainMs } })
        close('peer did not drain')
      }, drainMs)
      const onClose = (): void => clearTimeout(timer)
      target.once('drain', () => {
        clearTimeout(timer)
        target.off('close', onClose)
        if (!source.destroyed) source.resume()
      })
      target.once('close', onClose)
    }

    const toClient = (data: Buffer): void => write(client, upstream, data)

    const connectUpstream = (target: Target): Socket => {
      if (upstream !== null) return upstream
      const url = new URL(target.profile.upstreamUrl)
      const socket = connect(Number(url.port || 554), url.hostname)
      upstream = socket
      const connectTimer = setTimeout(() => {
        logger.warn('RTSP upstream connect timed out', { tags, meta: { connectMs } })
        close('upstream connect timeout')
      }, connectMs)
      socket.once('connect', () => clearTimeout(connectTimer))
      socket.once('close', () => clearTimeout(connectTimer))
      socket.setTimeout(idleMs, () => {
        logger.warn('RTSP upstream idle, dropped', { tags, meta: { idleMs } })
        close('upstream idle')
      })
      socket.on('data', (chunk: Buffer) => {
        try {
          for (const unit of upstreamParser.push(chunk)) {
            if (unit.kind === 'data') toClient(frame(unit.channel, unit.payload))
            else onUpstreamResponse(unit)
          }
        } catch (err) {
          logger.warn('RTSP upstream stream unreadable', {
            tags,
            meta: { error: err instanceof Error ? err.message : String(err) },
          })
          close('upstream unreadable')
        }
      })
      socket.on('error', (err) => {
        logger.warn('RTSP upstream connection failed', { tags, meta: { error: err.message } })
        close('upstream error')
      })
      socket.on('close', () => close('upstream closed'))
      return socket
    }

    let overflowLogged = false
    let urlMap: { readonly key: string; readonly map: UrlMap } | null = null
    const urlsOf = (target: Target): UrlMap => {
      const key = `${target.clientBase} ${target.upstreamBase}`
      if (urlMap === null || urlMap.key !== key) {
        urlMap = {
          key,
          map: new UrlMap(target.upstreamBase, target.clientBase, () => {
            if (overflowLogged) return
            overflowLogged = true
            logger.warn('RTSP front URL table is full, new controls are not mapped back', {
              tags,
              meta: { limit: MAX_MAPPED_URLS },
            })
          }),
        }
      }
      return urlMap.map
    }

    const onUpstreamResponse = (response: RtspMessage): void => {
      const method = pending.shift() ?? ''
      const target = current
      if (target === null) return
      // Nothing the source says about itself reaches the client: every absolute URL is the front's.
      const urls = urlsOf(target)
      let headers: readonly (readonly [string, string])[] = response.headers.map(
        ([key, value]) =>
          [
            key,
            key.toLowerCase() === 'content-base' ? urls.base(value) : urls.rewrite(value),
          ] as const,
      )
      let body = response.body
      if (method === 'DESCRIBE') {
        const sdp = withBackchannelTrack(urls.rewriteSdp(body.toString('utf8')), offerBackchannel)
        body = Buffer.from(sdp)
      }
      if (method === 'SETUP') {
        const session = headerOf(response, 'Session')
        if (session !== undefined) {
          upstreamSession = session.split(';')[0]?.trim() ?? null
          // The client only ever sees one Session id, whichever SETUP came first.
          const params = session.includes(';') ? session.slice(session.indexOf(';')) : ''
          headers = withHeader(headers, 'Session', `${localSession}${params}`)
        }
        upstreamSetup = true
      }
      toClient(serialize({ startLine: response.startLine, headers, body }))
    }

    const onRequest = (request: RtspMessage): void => {
      const [method = '', uri = ''] = request.startLine.split(' ')
      const cseq = headerOf(request, 'CSeq')
      if (method === 'OPTIONS') {
        toClient(respond('200 OK', cseq, [['Public', PUBLIC_METHODS]]))
        return
      }
      const verdict = auth.verify({
        method,
        body: '',
        authorization: headerOf(request, 'Authorization'),
      })
      if (verdict !== 'ok') {
        if (verdict === 'denied') logger.warn('RTSP request refused: bad credentials', { tags })
        toClient(
          respond(
            '401 Unauthorized',
            cseq,
            auth
              .challengeHeaders(verdict === 'stale')
              .map((value) => ['WWW-Authenticate', value] as const),
          ),
        )
        return
      }
      const target = targetOf(uri, config.profiles)
      if (target === null) {
        toClient(respond('404 Not Found', cseq))
        return
      }
      if (current !== null && current.profile.name !== target.profile.name) {
        toClient(respond('459 Aggregate Operation Not Allowed', cseq))
        return
      }
      current = target
      const wantsBackchannel = requiresBackchannel(headerOf(request, 'Require'))
      if (wantsBackchannel && !config.backchannel) {
        logger.debug('RTSP backchannel refused: the camera has no intercom provider', { tags })
        toClient(
          respond('551 Option not supported', cseq, [
            ['Unsupported', 'www.onvif.org/ver20/backchannel'],
          ]),
        )
        return
      }
      if (method === 'DESCRIBE') offerBackchannel = wantsBackchannel

      if (method === 'SETUP' && target.rest.replace(/^\//, '') === BACKCHANNEL_CONTROL) {
        const transport = headerOf(request, 'Transport') ?? ''
        const channels = /interleaved=(\d+)-(\d+)/.exec(transport)
        if (!/RTP\/AVP\/TCP/i.test(transport) || channels === null) {
          toClient(respond('461 Unsupported Transport', cseq))
          return
        }
        backchannelChannel = Number(channels[1])
        toClient(
          respond('200 OK', cseq, [
            ['Transport', `RTP/AVP/TCP;unicast;interleaved=${channels[1]}-${channels[2]}`],
            ['Session', localSession],
          ]),
        )
        return
      }
      if (!upstreamSetup && (method === 'PLAY' || method === 'TEARDOWN' || method === 'PAUSE')) {
        if (method === 'TEARDOWN') void relay.end()
        toClient(respond('200 OK', cseq, [['Session', localSession]]))
        return
      }
      if (method === 'TEARDOWN') void relay.end()

      let headers = withHeader(request.headers, 'Require', null)
      headers = withHeader(headers, 'Session', upstreamSession)
      headers = withHeader(headers, 'Authorization', null)
      // The front is the one dial to the broker for an ONVIF client, so it
      // declares who holds the slot (the client's own agent is its business).
      headers = withHeader(
        headers,
        'User-Agent',
        formatConsumerUserAgent({
          kind: 'onvif',
          ownerAddonId: 'export-onvif',
          label: target.profile.name,
        }),
      )
      pending.push(method)
      write(
        connectUpstream(target),
        client,
        serialize({
          startLine: `${method} ${urlsOf(target).upstreamTarget(target.rest)} RTSP/1.0`,
          headers,
          body: request.body,
        }),
      )
    }

    client.on('data', (chunk: Buffer) => {
      try {
        for (const unit of parser.push(chunk)) {
          if (unit.kind === 'message') {
            onRequest(unit)
          } else if (unit.channel === backchannelChannel) {
            relay.onRtp(unit.payload)
          } else if (backchannelChannel !== null && unit.channel === backchannelChannel + 1) {
            // RTCP of the backchannel: nothing to relay.
          } else {
            if (upstream !== null) write(upstream, client, frame(unit.channel, unit.payload))
          }
        }
      } catch (err) {
        if (err instanceof RtspParseError)
          logger.warn('RTSP client sent garbage', { tags, meta: { error: err.message } })
        close('client protocol error')
      }
    })
  }

  const server: Server = createServer(handleClient)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, config.bindHost, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : config.port
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      }),
  }
}
