import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddonDataPlane, AddonDataPlaneServeOptions } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { Z2M_IMAGE_MAX_BYTES, Z2mImageCache, type ImageFetch } from '../z2m-images.js'
import { recordingLogger } from './fakes.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

interface Reply {
  status: number | null
  headers: Record<string, unknown>
  body: unknown
}

async function call(c: Z2mImageCache, url: string, method = 'GET'): Promise<Reply> {
  const reply: Reply = { status: null, headers: {}, body: null }
  const res = {
    writeHead(status: number, headers?: Record<string, unknown>) {
      reply.status = status
      reply.headers = headers ?? {}
      return res
    },
    end(body?: unknown) {
      reply.body = body ?? null
      return res
    },
  }
  // A request/response double: only the members the handler touches.
  await c.handler({ url, method } as IncomingMessage, res as unknown as ServerResponse)
  return reply
}

describe('Z2mImageCache.handler', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  function setup(fetchImpl?: ImageFetch) {
    const dir = mkdtempSync(join(tmpdir(), 'z2m-hnd-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'M.png'), PNG)
    const c = new Z2mImageCache()
    c.configure({
      dir,
      logger: recordingLogger(),
      ...(fetchImpl === undefined ? {} : { fetchImpl }),
    })
    return { c, dir }
  }

  it('serves a cached picture as image/png', async () => {
    const { c } = setup()
    const r = await call(c, '/M.png')
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('image/png')
    expect(r.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.from(r.body as Uint8Array)).toEqual(Buffer.from(PNG))
  })

  it.each([
    '/..%2fM.png',
    '/../M.png',
    '/%2e%2e.png',
    '/%2e%2e%2fM.png',
    '/nope.png',
    '/M.png/x',
  ])('answers 404 for %s', async (url) => {
    const { c } = setup()
    expect((await call(c, url)).status).toBe(404)
  })

  it.each(['POST', 'PUT', 'DELETE'])('refuses %s', async (method) => {
    const { c } = setup()
    expect((await call(c, '/M.png', method)).status).toBe(404)
  })

  it('is registered on the data plane at the viewer tier (D1126)', async () => {
    const { c } = setup()
    const seen: AddonDataPlaneServeOptions[] = []
    const plane: AddonDataPlane = {
      proxy: async () => {
        throw new Error('not used')
      },
      serve: async (o) => {
        seen.push(o)
        return {
          baseUrl: 'x',
          prefix: o.prefix,
          dispose: async () => undefined,
        }
      },
    }
    await c.serve(plane)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.access).toBe('viewer')
    expect(seen[0]?.handler).toBe(c.handler)
  })

  it('fetches with redirect: error', async () => {
    const inits: Array<{ redirect: string }> = []
    const { c } = setup(async (_u, init) => {
      inits.push(init)
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => PNG.buffer.slice(0),
      }
    })
    c.refFor('a', 'Other', null)
    await c.idle()
    expect(inits.map((i) => i.redirect)).toEqual(['error'])
  })

  it('rejects an oversized body (no file written)', async () => {
    const big = new Uint8Array(Z2M_IMAGE_MAX_BYTES + 1)
    big.set(PNG)
    const { c, dir } = setup(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => big.buffer.slice(0),
    }))
    c.refFor('a', 'Big', null)
    await c.idle()
    expect(readdirSync(dir)).toEqual(['M.png'])
  })

  it('rejects on content-length before reading the body', async () => {
    let read = false
    const { c, dir } = setup(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => String(Z2M_IMAGE_MAX_BYTES + 1) },
      arrayBuffer: async () => {
        read = true
        return PNG.buffer.slice(0)
      },
    }))
    c.refFor('a', 'Big', null)
    await c.idle()
    expect(read).toBe(false)
    expect(readdirSync(dir)).toEqual(['M.png'])
  })

  it('abandons a streamed body once it passes the cap', async () => {
    let cancelled = false
    let pulls = 0
    const body = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        pulls += 1
        ctrl.enqueue(new Uint8Array(200 * 1024))
      },
      cancel() {
        cancelled = true
      },
    })
    const { c, dir } = setup(async () => ({
      ok: true,
      status: 200,
      body,
      arrayBuffer: async () => new ArrayBuffer(0),
    }))
    c.refFor('a', 'Big', null)
    await c.idle()
    expect(cancelled).toBe(true)
    expect(pulls).toBeLessThan(10)
    expect(readdirSync(dir)).toEqual(['M.png'])
  })

  it('removes leftover .tmp files at configure', () => {
    const { c, dir } = setup()
    writeFileSync(join(dir, 'Half.png.tmp'), PNG)
    c.configure({ dir, logger: recordingLogger() })
    expect(readdirSync(dir)).toEqual(['M.png'])
  })
})
