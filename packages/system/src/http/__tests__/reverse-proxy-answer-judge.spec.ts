/**
 * The proxy's per-answer gate (D1274): the judge sees the answer's head before a byte of it leaves,
 * a refusal replaces the whole answer, and the camera header stays between the addon and the hub.
 */
import { createServer, type RequestListener, type Server } from 'node:http'
import { MEDIA_DEVICE_HEADER } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type AnswerJudge,
  personalResponseHeaders,
  proxyToUpstream,
  type ReverseProxyOptions,
} from '../reverse-proxy.js'

const servers: Server[] = []
async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler)
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return `http://127.0.0.1:${String(address.port)}`
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))))
})

const upstream: RequestListener = (req, res) => {
  req.resume()
  res.writeHead(200, { [MEDIA_DEVICE_HEADER]: '7', etag: '"1"' }).end('secret bytes')
}

const REFUSAL = {
  status: 404,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: '{"error":"Not found"}',
}

async function through(
  options: Pick<ReverseProxyOptions, 'judgeAnswer' | 'personal' | 'logger'>,
  init: RequestInit = {},
): Promise<Response> {
  const baseUrl = await listen(upstream)
  const hub = await listen((req, res) =>
    proxyToUpstream({
      baseUrl,
      secret: 's',
      principalHeaders: {},
      upstreamPath: '/x',
      clientReq: req,
      clientRes: res,
      ...options,
    }),
  )
  return fetch(hub, init)
}

describe('the answer judge', () => {
  it('sees the status and the camera, and relays what it allows', async () => {
    const judgeAnswer = vi.fn<AnswerJudge>(() => null)
    const res = await through({ judgeAnswer })
    expect([res.status, await res.text()]).toEqual([200, 'secret bytes'])
    expect(judgeAnswer).toHaveBeenCalledTimes(1)
    expect(judgeAnswer.mock.calls[0]?.[0]).toBe(200)
    expect(judgeAnswer.mock.calls[0]?.[1][MEDIA_DEVICE_HEADER]).toBe('7')
  })

  it('replaces a refused answer whole: status, headers and body', async () => {
    const res = await through({ judgeAnswer: () => REFUSAL })
    expect([res.status, await res.text()]).toEqual([404, REFUSAL.body])
    expect(res.headers.get('etag')).toBeNull()
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('refuses a HEAD and a request with a body the same way', async () => {
    const head = await through({ judgeAnswer: () => REFUSAL }, { method: 'HEAD' })
    expect([head.status, await head.text()]).toEqual([404, ''])
    const post = await through({ judgeAnswer: () => REFUSAL }, { method: 'POST', body: 'x' })
    expect([post.status, await post.text()]).toEqual([404, REFUSAL.body])
  })

  it('a judge that throws relays nothing', async () => {
    const res = await through({
      judgeAnswer: () => {
        throw new Error('no lookup')
      },
    })
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret')
  })

  it('the camera header never reaches a client, judged or not', async () => {
    expect((await through({})).headers.get(MEDIA_DEVICE_HEADER)).toBeNull()
    const judged = await through({ judgeAnswer: () => null })
    expect(judged.headers.get(MEDIA_DEVICE_HEADER)).toBeNull()
  })
})

describe('a personal answer', () => {
  it('is private, keyed on the credential, and keeps its lifetime', () => {
    expect(
      personalResponseHeaders({
        'cache-control': 'public, max-age=60, s-maxage=600, immutable',
        vary: 'Origin, cookie',
      }),
    ).toEqual({
      'cache-control': 'private, max-age=60, immutable',
      vary: 'Origin, cookie, Authorization',
    })
    expect(personalResponseHeaders({})).toEqual({
      'cache-control': 'private',
      vary: 'Authorization, Cookie',
    })
  })
})
