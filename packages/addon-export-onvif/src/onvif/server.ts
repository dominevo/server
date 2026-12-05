/**
 * The HTTP side of one exposed camera: SOAP services under `/onvif/*`, the snapshot at
 * `/snapshot.jpg`. Authentication gates everything except the few operations an NVR needs
 * before it has credentials (time, capabilities, identity).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Authenticator } from './auth.js'
import { handleOpenDeviceOperation, type ServiceContext } from './device-service.js'
import { EventHub } from './events-service.js'
import { handleMediaOperation } from './media-service.js'
import { handlePtzOperation } from './ptz-service.js'
import { actionNotSupported, notAuthorized, operationOf } from './soap.js'
import type { OnvifDeps, OnvifEvent, OnvifServerHandle, OnvifServiceConfig } from './types.js'

const MAX_BODY = 1024 * 1024
const SNAPSHOT_MIN_INTERVAL_MS = 1000
const SWEEP_MS = 60_000
const SOAP_TYPE = 'application/soap+xml; charset=utf-8'

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) {
        resolve(null)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => resolve(null))
  })
}

function send(
  res: ServerResponse,
  status: number,
  body: string,
  headers: Record<string, string | string[]> = {},
): void {
  res.writeHead(status, { 'Content-Type': SOAP_TYPE, ...headers })
  res.end(body)
}

export async function startOnvifServer(
  config: OnvifServiceConfig,
  deps: OnvifDeps,
): Promise<OnvifServerHandle> {
  const auth = new Authenticator({ username: config.username, password: config.password })
  const events = new EventHub()
  let lastSnapshot = 0
  let boundPort = config.port

  const context = (): ServiceContext => ({
    config,
    base: `http://${config.advertiseHost}:${config.advertisePort ?? boundPort}/onvif`,
  })

  const snapshot = async (res: ServerResponse): Promise<void> => {
    const now = Date.now()
    if (now - lastSnapshot < SNAPSHOT_MIN_INTERVAL_MS) {
      res.writeHead(429, { 'Retry-After': '1' })
      res.end()
      return
    }
    lastSnapshot = now
    try {
      const jpeg = await deps.getSnapshot()
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': jpeg.length,
        'Cache-Control': 'no-cache',
      })
      res.end(jpeg)
    } catch (err) {
      deps.logger.warn('snapshot failed', {
        tags: { deviceId: config.deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      res.writeHead(502)
      res.end()
    }
  }

  const soap = async (
    req: IncomingMessage,
    res: ServerResponse,
    url: string,
    body: string,
  ): Promise<void> => {
    const op = operationOf(body)
    if (op === null) {
      // A client that negotiates Digest sends an empty POST first: it is owed the challenge, not a 400.
      const first = auth.verify({
        method: req.method ?? 'POST',
        body,
        authorization: req.headers.authorization,
      })
      if (first === 'challenge' || first === 'stale') {
        send(res, 401, notAuthorized(), {
          'WWW-Authenticate': auth.challengeHeaders(first === 'stale'),
        })
        return
      }
      send(res, 400, actionNotSupported())
      return
    }
    const ctx = context()
    const open = handleOpenDeviceOperation(op, ctx)
    if (open !== null) {
      send(res, 200, open)
      return
    }
    const verdict = auth.verify({
      method: req.method ?? 'POST',
      body,
      authorization: req.headers.authorization,
    })
    if (verdict === 'challenge' || verdict === 'stale') {
      send(res, 401, notAuthorized(), {
        'WWW-Authenticate': auth.challengeHeaders(verdict === 'stale'),
      })
      return
    }
    if (verdict === 'denied') {
      deps.logger.warn('ONVIF request refused: bad credentials', {
        tags: { deviceId: config.deviceId },
      })
      send(res, 401, notAuthorized())
      return
    }
    if (url.includes('/media_service')) {
      send(res, 200, handleMediaOperation(op, ctx, body) ?? actionNotSupported())
    } else if (url.includes('/ptz_service')) {
      send(res, 200, (await handlePtzOperation(op, ctx, deps, body)) ?? actionNotSupported())
    } else if (url.includes('/event_service')) {
      send(res, 200, events.handle(op, ctx, body, url))
    } else {
      send(res, 200, actionNotSupported())
    }
  }

  const server: Server = createServer((req, res) => {
    const url = req.url ?? '/'
    void (async () => {
      try {
        if (req.method === 'GET' && url.startsWith('/snapshot.jpg')) {
          const verdict = auth.verify({
            method: 'GET',
            body: '',
            authorization: req.headers.authorization,
          })
          if (verdict !== 'ok') {
            res.writeHead(401, { 'WWW-Authenticate': auth.challengeHeaders(verdict === 'stale') })
            res.end()
            return
          }
          await snapshot(res)
          return
        }
        if (req.method !== 'POST') {
          res.writeHead(405)
          res.end()
          return
        }
        const body = await readBody(req)
        if (body === null) {
          res.writeHead(413)
          res.end()
          return
        }
        await soap(req, res, url, body)
      } catch (err) {
        deps.logger.error('ONVIF request failed', {
          tags: { deviceId: config.deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
        if (!res.headersSent) res.writeHead(500)
        res.end()
      }
    })()
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, config.bindHost, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  boundPort = typeof address === 'object' && address !== null ? address.port : config.port
  const sweeper = setInterval(() => events.sweep(), SWEEP_MS)
  sweeper.unref()

  return {
    port: boundPort,
    emit: (event: OnvifEvent) => events.push(event),
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(sweeper)
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
