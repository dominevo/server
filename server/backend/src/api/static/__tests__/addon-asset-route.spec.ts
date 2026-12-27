/** The asset route with the real compressor, registered in the order of `main.ts` (D1297). */
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import fastifyCompress from '@fastify/compress'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAddonAssetRoute } from '../addon-asset-route'
import { AssetDigests } from '../asset-digests'

const sha = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex')
const ONE = `/* one */${'x'.repeat(5000)}`
const TWO = `/* two */${'x'.repeat(5000)}`
const URL = '/api/addon-assets/demo/dist/rn-app/index.native.js'

describe('/api/addon-assets/:addonId/*', () => {
  let pkg: string
  let bundle: string
  let app: FastifyInstance
  let digests: AssetDigests

  beforeEach(async () => {
    pkg = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'asset-route-')))
    fs.mkdirSync(path.join(pkg, 'dist', 'rn-app'), { recursive: true })
    bundle = path.join(pkg, 'dist', 'rn-app', 'index.native.js')
    fs.writeFileSync(bundle, ONE)
    fs.writeFileSync(path.join(pkg, 'dist', 'rn-app', 'icon.svg'), '<svg/>')
    fs.writeFileSync(path.join(pkg, 'package.json'), '{}')
    digests = new AssetDigests({ now: () => Date.now() + 60_000 })
    app = Fastify()
    await app.register(fastifyCompress, { global: true, threshold: 1024 })
    registerAddonAssetRoute(app, {
      rootOf: (id) =>
        id === 'demo' ? { baseDir: pkg, confineDir: pkg, publicPaths: ['dist/rn-app/'] } : null,
      digests,
      logger: { debug: vi.fn() },
    })
    await app.ready()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await app.close()
    fs.rmSync(pkg, { recursive: true, force: true })
  })
  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url, headers })

  it('without the parameter a bundle keeps the day cache and an icon revalidates', async () => {
    const js = await get(URL)
    expect([js.statusCode, js.headers['cache-control'], js.body]).toEqual([
      200,
      'public, max-age=86400',
      ONE,
    ])
    const icon = await get('/api/addon-assets/demo/dist/rn-app/icon.svg')
    expect(icon.headers['cache-control']).toBe('no-cache')
    const again = await get('/api/addon-assets/demo/dist/rn-app/icon.svg?v=2', {
      'if-none-match': String(icon.headers['etag']),
    })
    expect(again.statusCode).toBe(304)
  })

  it('the bytes asked for are served and may be kept for ever', async () => {
    const res = await get(`${URL}?v=1&sha256=${sha(ONE)}`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(res.headers['content-type']).toBe('application/javascript; charset=utf-8')
    expect(res.body).toBe(ONE)
  })

  it.each([
    ['gzip', gunzipSync],
    ['br', brotliDecompressSync],
  ] as const)('the digest is of the file, whatever the transfer: %s', async (encoding, decode) => {
    const res = await get(`${URL}?sha256=${sha(ONE)}`, { 'accept-encoding': encoding })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-encoding']).toBe(encoding)
    expect(res.headers['vary']).toContain('accept-encoding')
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(sha(decode(res.rawPayload))).toBe(sha(ONE))
  })

  it('another build is refused with 409, never stored', async () => {
    const res = await get(`${URL}?sha256=${sha(TWO)}`)
    expect(res.statusCode).toBe(409)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.json()).toMatchObject({ reason: 'sha256-mismatch' })
  })

  it('a refusal the memo can give reads no content', async () => {
    await digests.digestOf(bundle)
    const read = vi.spyOn(fs.promises, 'readFile')
    expect((await get(`${URL}?sha256=${sha(TWO)}`)).statusCode).toBe(409)
    expect(read).not.toHaveBeenCalled()
  })

  it('an update between the check and the read is refused, not sent under the old digest', async () => {
    await digests.digestOf(bundle)
    const peek = digests.peek.bind(digests)
    vi.spyOn(digests, 'peek').mockImplementation(async (file) => {
      const known = await peek(file)
      fs.writeFileSync(bundle, TWO)
      return known
    })
    const res = await get(`${URL}?sha256=${sha(ONE)}`)
    expect(res.statusCode).toBe(409)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it.each([
    ['empty', ''],
    ['short', 'abc'],
    ['upper case', sha(ONE).toUpperCase()],
    ['too long', `${sha(ONE)}0`],
    ['twice', `${sha(ONE)}&sha256=${sha(ONE)}`],
  ])('a malformed digest is 400: %s', async (_name, value) => {
    const res = await get(`${URL}?sha256=${value}`)
    expect(res.statusCode).toBe(400)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.json()).toMatchObject({ reason: 'invalid-sha256' })
  })

  it.each([
    ['/api/addon-assets/demo/package.json', 403],
    ['/api/addon-assets/demo/dist/rn-app/..%2f..%2fpackage.json', 403],
    ['/api/addon-assets/demo/dist/rn-app/none.js', 404],
    ['/api/addon-assets/other/dist/rn-app/index.native.js', 404],
  ])('the parameter opens nothing: %s', async (url, status) => {
    const bare = await get(url)
    expect(bare.statusCode).toBe(status)
    for (const value of [sha('{}'), sha(ONE), 'malformed']) {
      const res = await get(`${url}?sha256=${value}`)
      expect([res.statusCode, res.body]).toEqual([bare.statusCode, bare.body])
    }
  })
})
