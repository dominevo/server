import { createServer, type IncomingHttpHeaders, request, type Server } from 'node:http'
import { CALLER_OWN_SESSION_HEADER, dataPlaneCallerOf } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { proxyToUpstream } from '../reverse-proxy.js'

const servers: Server[] = []

async function listen(server: Server): Promise<number> {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('server did not bind')
  return address.port
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((err) => (err === undefined ? resolve() : reject(err))),
          ),
      ),
  )
})

describe('proxyToUpstream', () => {
  it('replays a request body already consumed by the host framework', async () => {
    let received = ''
    const upstreamPort = await listen(
      createServer((req, res) => {
        req.setEncoding('utf8')
        req.on('data', (chunk: string) => {
          received += chunk
        })
        req.on('end', () => res.writeHead(204).end())
      }),
    )
    const proxyPort = await listen(
      createServer((req, res) => {
        req.resume()
        req.on('end', () => {
          proxyToUpstream({
            baseUrl: `http://127.0.0.1:${upstreamPort}`,
            principalHeaders: {},
            secret: 'test-secret',
            upstreamPath: req.url ?? '/',
            clientReq: req,
            clientRes: res,
            replayBody: Buffer.from('{"data":"q"}'),
          })
        })
      }),
    )

    const response = await fetch(`http://127.0.0.1:${proxyPort}/terminal/in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"ignored":"raw stream was consumed"}',
    })

    expect(response.status).toBe(204)
    expect(received).toBe('{"data":"q"}')
  })

  it('replays a consumed body that arrived chunked under ONE framing: its length, never the chunked header too', async () => {
    let received = ''
    let framing: { readonly length: string | undefined; readonly encoding: string | undefined } = {
      length: undefined,
      encoding: undefined,
    }
    const upstreamPort = await listen(
      createServer((req, res) => {
        framing = {
          length: req.headers['content-length'],
          encoding: req.headers['transfer-encoding'],
        }
        req.setEncoding('utf8')
        req.on('data', (chunk: string) => {
          received += chunk
        })
        req.on('end', () => res.writeHead(200, { 'content-length': '2' }).end('ok'))
      }),
    )
    const body = '{"data":"q"}'
    const proxyPort = await listen(
      createServer((req, res) => {
        const pieces: Buffer[] = []
        req.on('data', (piece: Buffer) => pieces.push(piece))
        req.on('end', () => {
          proxyToUpstream({
            baseUrl: `http://127.0.0.1:${upstreamPort}`,
            principalHeaders: {},
            secret: 'test-secret',
            upstreamPath: req.url ?? '/',
            clientReq: req,
            clientRes: res,
            replayBody: Buffer.concat(pieces),
          })
        })
      }),
    )
    // No declared length: the client sends `Transfer-Encoding: chunked`.
    const answer = await new Promise<{ readonly status: number; readonly text: string }>(
      (resolve, reject) => {
        const post = request(
          {
            host: '127.0.0.1',
            port: proxyPort,
            path: '/backend/say',
            method: 'POST',
            headers: { 'content-type': 'application/json' },
          },
          (res) => {
            let text = ''
            res.setEncoding('utf8')
            res.on('data', (chunk: string) => {
              text += chunk
            })
            res.on('end', () => resolve({ status: res.statusCode ?? 0, text }))
          },
        )
        post.on('error', reject)
        post.write(body)
        post.end()
      },
    )
    expect(answer).toEqual({ status: 200, text: 'ok' })
    expect(received).toBe(body)
    expect(framing).toEqual({ length: String(Buffer.byteLength(body)), encoding: undefined })
  })

  it('answers a client that announced a trailer: the announcement is dropped with its framing', async () => {
    let announced: string | undefined = 'unset'
    const upstreamPort = await listen(
      createServer((req, res) => {
        announced = req.headers.trailer
        req.resume()
        req.on('end', () => res.writeHead(200, { 'content-length': '2' }).end('ok'))
      }),
    )
    let thrown: unknown = null
    const proxyPort = await listen(
      createServer((req, res) => {
        req.resume()
        req.on('end', () => {
          try {
            proxyToUpstream({
              baseUrl: `http://127.0.0.1:${upstreamPort}`,
              principalHeaders: {},
              secret: 'test-secret',
              upstreamPath: req.url ?? '/',
              clientReq: req,
              clientRes: res,
              replayBody: Buffer.from('{}'),
            })
          } catch (err) {
            thrown = err
            res.writeHead(500).end()
          }
        })
      }),
    )
    const status = await new Promise<number>((resolve, reject) => {
      const post = request(
        {
          host: '127.0.0.1',
          port: proxyPort,
          path: '/backend/say',
          method: 'POST',
          headers: { 'transfer-encoding': 'chunked', trailer: 'x-t' },
        },
        (res) => {
          res.resume()
          res.on('end', () => resolve(res.statusCode ?? 0))
        },
      )
      post.on('error', reject)
      post.end('{}')
    })
    expect(thrown).toBeNull()
    expect(status).toBe(200)
    expect(announced).toBeUndefined()
  })

  it('keeps the CORS headers the edge stamped on the hijacked response (D707)', async () => {
    const upstreamPort = await listen(
      createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'image/jpeg' }).end('image')
      }),
    )
    const proxyPort = await listen(
      createServer((req, res) => {
        // What the hub's onRequest hook does before `reply.hijack()`.
        res.setHeader('access-control-allow-origin', 'null')
        res.setHeader('vary', 'Origin')
        proxyToUpstream({
          baseUrl: `http://127.0.0.1:${upstreamPort}`,
          principalHeaders: {},
          secret: 'test-secret',
          upstreamPath: req.url ?? '/',
          clientReq: req,
          clientRes: res,
        })
      }),
    )

    const response = await fetch(`http://127.0.0.1:${proxyPort}/event-media/1`, {
      headers: { origin: 'null', authorization: 'Bearer test' },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('null')
    expect(await response.text()).toBe('image')
  })

  it('drops an upstream CORS policy — the edge owns it, and a `*` must not reach a refused origin', async () => {
    const upstreamPort = await listen(
      createServer((_req, res) => {
        res
          .writeHead(206, {
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'content-range',
            'content-range': 'bytes 0-1/10',
            vary: 'Accept-Encoding',
          })
          .end('ok')
      }),
    )
    const proxyPort = await listen(
      createServer((req, res) => {
        // The edge refused this origin: it stamped Vary only, no grant.
        res.setHeader('vary', 'Origin')
        proxyToUpstream({
          baseUrl: `http://127.0.0.1:${upstreamPort}`,
          principalHeaders: {},
          secret: 'test-secret',
          upstreamPath: req.url ?? '/',
          clientReq: req,
          clientRes: res,
        })
      }),
    )

    const response = await fetch(`http://127.0.0.1:${proxyPort}/custom-cors`, {
      headers: { origin: 'https://evil.example' },
    })

    expect(response.status).toBe(206)
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('access-control-expose-headers')).toBeNull()
    expect(response.headers.get('content-range')).toBe('bytes 0-1/10')
    expect(response.headers.get('vary')).toBe('Origin, Accept-Encoding')
  })

  it('a forged caller or share header never reaches the addon; the hub writes its own', async () => {
    const seen: IncomingHttpHeaders[] = []
    const upstreamPort = await listen(
      createServer((req, res) => {
        seen.push(req.headers)
        res.writeHead(204).end()
      }),
    )
    const answers: Record<string, string>[] = [
      { 'x-dominevo-user-id': 'u-ann', 'x-dominevo-user-admin': '0' },
      // A public plane: the hub verified nobody.
      {},
    ]
    const proxyPort = await listen(
      createServer((req, res) => {
        proxyToUpstream({
          baseUrl: `http://127.0.0.1:${upstreamPort}`,
          principalHeaders: answers.shift() ?? {},
          secret: 'test-secret',
          upstreamPath: req.url ?? '/',
          clientReq: req,
          clientRes: res,
        })
      }),
    )
    const forged = {
      'X-Dominevo-User': 'root',
      'x-dominevo-user-id': 'admin-1',
      'x-dominevo-user-admin': '1',
      'x-dominevo-device-binding': '99',
      'x-dominevo-user-feature': 'ai.assist',
      'x-dominevo-share-kind': 'grid-view',
      'x-dominevo-share-devices': '1,2',
      [CALLER_OWN_SESSION_HEADER]: '1',
      'x-dominevo-lang': 'it',
    }
    await fetch(`http://127.0.0.1:${proxyPort}/file/1`, { headers: forged })
    await fetch(`http://127.0.0.1:${proxyPort}/link/1`, { headers: forged })

    expect(dataPlaneCallerOf({ headers: seen[0] ?? {} })).toEqual({
      kind: 'person',
      userId: 'u-ann',
      username: null,
      isAdmin: false,
      deviceBinding: null,
      ownSession: false,
      feature: null,
      ticket: null,
    })
    expect(dataPlaneCallerOf({ headers: seen[1] ?? {} })).toEqual({ kind: 'unknown' })
    // What is the client's to say still travels.
    expect(seen[1]?.['x-dominevo-lang']).toBe('it')
  })
})
