import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CCU_IMAGE_RETRY_MS,
  CcuImageCache,
  ccuImageCandidates,
  imageKeyOf,
  type ImageFetch,
} from '../ccu/ccu-images.js'
import { RecordingLogger } from './recording-logger.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const BASE = 'http://ccu.example.test'

function ok(bytes: Uint8Array): Awaited<ReturnType<ImageFetch>> {
  return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(bytes).buffer }
}
const notFound: Awaited<ReturnType<ImageFetch>> = {
  ok: false,
  status: 404,
  arrayBuffer: async () => new ArrayBuffer(0),
}

async function call(
  c: CcuImageCache,
  url: string,
): Promise<{ status: number | null; body: unknown }> {
  const reply: { status: number | null; body: unknown } = { status: null, body: null }
  const res = {
    writeHead(status: number) {
      reply.status = status
      return res
    },
    end(body?: unknown) {
      reply.body = body ?? null
      return res
    },
  }
  await c.handler({ url, method: 'GET' } as IncomingMessage, res as unknown as ServerResponse)
  return reply
}

describe('the CCU device type pictures', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })
  function setup(fetchImpl: ImageFetch, now: () => number = () => 0) {
    const dir = mkdtempSync(join(tmpdir(), 'ccu-img-'))
    dirs.push(dir)
    const logger = new RecordingLogger()
    const cache = new CcuImageCache()
    cache.configure({ dir, logger, fetchImpl, now })
    return { cache, dir, logger }
  }

  it('only a safe type name is a key, and the paths tried come from the CCU WebUI folders', () => {
    expect(imageKeyOf('HmIP-PSM')).toBe('HmIP-PSM')
    expect(imageKeyOf('../etc/passwd')).toBeNull()
    expect(imageKeyOf('a/b')).toBeNull()
    expect(imageKeyOf(null)).toBeNull()
    const paths = ccuImageCandidates('HmIP-PSM')
    expect(paths[0]).toBe('/config/img/devices/250/HmIP-PSM.png')
    expect(paths).toContain('/config/img/devices/50/hmip-psm_thumb.png')
    expect(paths.every((p) => p.startsWith('/config/img/devices/'))).toBe(true)
  })

  it('has no ref before the picture is on disk, starts one download, then serves it', async () => {
    const asked: string[] = []
    const { cache } = setup(async (url) => {
      asked.push(url)
      return url.endsWith('/config/img/devices/250/HmIP-PSM.png') ? ok(PNG) : notFound
    })
    expect(cache.refFor('hm', 'HmIP-PSM', BASE)).toBeNull()
    expect(cache.refFor('hm', 'HmIP-PSM', BASE)).toBeNull() // already in flight: not a second fetch
    await cache.idle()
    expect(asked).toEqual([`${BASE}/config/img/devices/250/HmIP-PSM.png`])
    expect(cache.refFor('hm', 'HmIP-PSM', BASE)).toBe('/addon/hm/ccu-images/HmIP-PSM.png')
    const served = await call(cache, '/HmIP-PSM.png')
    expect(served.status).toBe(200)
    expect(Buffer.from(served.body as Uint8Array)).toEqual(Buffer.from(PNG))
  })

  it('falls through the candidate paths until one is a PNG', async () => {
    const { cache } = setup(async (url) => {
      if (url.endsWith('/devices/250/HmIP-PSM.png')) return ok(new Uint8Array([1, 2, 3])) // admin-path-ok: CCU image path
      return url.endsWith('/devices/50/HmIP-PSM_thumb.png') ? ok(PNG) : notFound // admin-path-ok: CCU image path
    })
    cache.refFor('hm', 'HmIP-PSM', BASE)
    await cache.idle()
    expect(cache.refFor('hm', 'HmIP-PSM', BASE)).not.toBeNull()
  })

  it('keeps null and retries a type the CCU has no picture for only after the cooldown', async () => {
    let calls = 0
    let clock = 0
    const { cache, logger } = setup(
      async () => {
        calls += 1
        return notFound
      },
      () => clock,
    )
    cache.refFor('hm', 'HM-XX', BASE)
    await cache.idle()
    const first = calls
    expect(first).toBe(ccuImageCandidates('HM-XX').length)
    expect(cache.refFor('hm', 'HM-XX', BASE)).toBeNull()
    await cache.idle()
    expect(calls).toBe(first)
    clock = CCU_IMAGE_RETRY_MS + 1
    cache.refFor('hm', 'HM-XX', BASE)
    await cache.idle()
    expect(calls).toBe(first * 2)
    expect(logger.lines.some((e) => e.level === 'warn')).toBe(true)
  })

  it('does nothing while the CCU address is unknown, and refuses an unsafe type', async () => {
    let calls = 0
    const { cache } = setup(async () => {
      calls += 1
      return ok(PNG)
    })
    expect(cache.refFor('hm', 'HmIP-PSM', null)).toBeNull()
    expect(cache.refFor('hm', '../x', BASE)).toBeNull()
    await cache.idle()
    expect(calls).toBe(0)
  })

  it('a request never fetches: a type that is not cached is a 404', async () => {
    let calls = 0
    const { cache } = setup(async () => {
      calls += 1
      return ok(PNG)
    })
    expect((await call(cache, '/HmIP-PSM.png')).status).toBe(404)
    expect((await call(cache, '/..%2Fsecret.png')).status).toBe(404)
    expect(calls).toBe(0)
  })

  it('rebuilds its index from the directory after a restart and drops half-written files', async () => {
    const { cache, dir } = setup(async () => ok(PNG))
    cache.refFor('hm', 'HmIP-PSM', BASE)
    await cache.idle()
    const again = new CcuImageCache()
    again.configure({ dir, logger: new RecordingLogger() })
    expect(again.refFor('hm', 'HmIP-PSM', null)).toBe('/addon/hm/ccu-images/HmIP-PSM.png')
    expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })
})
