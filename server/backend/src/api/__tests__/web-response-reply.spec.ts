/**
 * A tRPC answer keeps its status and headers, compressed or not (planning#1657):
 * the real adapter and the real compressor, registered in the order of `main.ts`.
 */
import { gunzipSync } from 'node:zlib'
import fastifyCompress from '@fastify/compress'
import { initTRPC, TRPCError } from '@trpc/server'
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markSseRequestNoCompression } from '../sse-no-compression.js'
import { registerWebResponseReply } from '../web-response-reply.js'

const LONG = 'x'.repeat(5000)
const t = initTRPC.create()
const router = t.router({
  short: t.procedure.query(() => 'ok'),
  long: t.procedure.query(() => LONG),
  refused: t.procedure.query((): string => {
    throw new TRPCError({ code: 'UNAUTHORIZED' })
  }),
})

describe('the status and headers of an API answer', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = Fastify()
    app.addHook('onRequest', async (request) => {
      markSseRequestNoCompression(request)
    })
    registerWebResponseReply(app)
    await app.register(fastifyCompress, { global: true, threshold: 1024 })
    await app.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router,
        responseMeta: () => ({
          headers: new Headers([
            ['x-kept', 'yes'],
            ['set-cookie', 'a=1'],
            ['set-cookie', 'b=2'],
          ]),
        }),
      },
    })
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
  })

  const call = (path: string, encoding: string | undefined, accept = 'application/json') =>
    app.inject({
      method: 'GET',
      url: `/trpc/${path}`,
      headers: { accept, ...(encoding === undefined ? {} : { 'accept-encoding': encoding }) },
    })

  for (const encoding of [undefined, 'gzip', 'br']) {
    const named = encoding ?? 'no compression'

    it(`a refused call says so (${named})`, async () => {
      const res = await call('refused', encoding)
      expect(res.statusCode).toBe(401)
      expect(res.headers['content-type']).toContain('application/json')
      expect(res.headers['content-encoding']).toBe(encoding)
    })

    it(`a good call keeps its headers, each cookie once (${named})`, async () => {
      const res = await call('long', encoding)
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-type']).toContain('application/json')
      expect(res.headers['x-kept']).toBe('yes')
      expect(res.headers['set-cookie']).toEqual(['a=1', 'b=2'])
    })
  }

  it('the body is whole after the compressor', async () => {
    const res = await call('long', 'gzip')
    expect(gunzipSync(res.rawPayload).toString()).toContain(LONG)
    expect((await call('short', undefined)).body).toContain('ok')
  })

  it('a request for an event stream is not touched', async () => {
    const res = await call('refused', 'gzip', 'text/event-stream')
    expect(res.statusCode).toBe(401)
    expect(res.headers['content-encoding']).toBeUndefined()
  })
})
