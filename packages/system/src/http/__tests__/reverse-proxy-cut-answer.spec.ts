/**
 * An addon that stops half-way through its answer: the client must see the cut. Real sockets on every hop.
 */
import {
  createServer,
  get,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { Socket } from 'node:net'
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
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

type Handler = (req: IncomingMessage, res: ServerResponse) => void

async function through(upstream: Handler): Promise<number> {
  const upstreamPort = await listen(createServer(upstream))
  return listen(
    createServer((clientReq, clientRes) =>
      proxyToUpstream({
        baseUrl: `http://127.0.0.1:${upstreamPort}`,
        secret: 's',
        upstreamPath: clientReq.url ?? '/',
        clientReq,
        clientRes,
        principalHeaders: {},
      }),
    ),
  )
}

/** What a client ends up with; `whole` is what HTTP itself says about the body. */
function read(port: number): Promise<{ readonly whole: boolean; readonly body: string }> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, agent: false }, (res) => {
      let body = ''
      res.on('data', (piece: Buffer) => {
        body += piece.toString()
      })
      res.on('error', () => undefined)
      res.on('close', () => resolve({ whole: res.complete, body }))
    }).on('error', reject)
  })
}

const cut = (socket: Socket | null): void => {
  setTimeout(() => socket?.destroy(), 20)
}

describe('an answer the addon cuts short', () => {
  it.each([
    ['of a declared length', { 'content-length': '100' }],
    ['sent in chunks', {}],
  ])(
    'a body %s reaches the client as a cut, not as a wait and not as whole',
    async (_n, headers) => {
      const port = await through((_req, res) => {
        res.writeHead(200, headers)
        res.write('ten bytes!')
        cut(res.socket)
      })
      expect(await read(port)).toEqual({ whole: false, body: 'ten bytes!' })
    },
    5_000,
  )

  it('a whole answer stays whole', async () => {
    const port = await through((_req, res) => res.writeHead(200).end('all of it'))
    expect(await read(port)).toEqual({ whole: true, body: 'all of it' })
  })
})
