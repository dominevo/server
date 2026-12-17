/**
 * `?w=<px>` on a delivery's still and GIF, and HEAD (planning#1282 P4): the watch asks for a
 * picture no wider than its screen. Aspect kept, never upscaled, clamped to 64..1280, an invalid
 * width is 400, the derived bytes are cached per (artifact, width).
 *
 * Disarm (each new check): drop the ladder snap and `w=200` is no longer 256; drop the single-flight and
 * two concurrent asks resize twice; drop the cache and a repeat resizes again; do not cache `unchanged`
 * and a narrow source is re-decoded; drop `.rotate()` and an EXIF-turned picture comes out sideways;
 * drop the limiter and more than two resizes run at once. Before that: make `parseWidth` return `absent` and the width is ignored (full-size bytes); drop the
 * clamp and `w=5` makes a 5 px picture; drop the `unchanged` branch and a narrow source is upscaled;
 * drop the HEAD branch and HEAD answers 405.
 */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type IScopedLogger,
  type LogExtras,
  type LogTags,
} from '@dominevo/types'
import sharp from 'sharp'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { NcDeliveryIndex } from '../delivery-index.js'
import { createDeliveryMediaHandler } from '../delivery-media-plane.js'
import {
  type CachedOutcome,
  DerivedMediaCache,
  MAX_CONCURRENT_RESIZES,
  parseWidth,
  resizeToWidth,
  type ResizeFn,
  type ResizeOutcome,
} from '../delivery-media-resize.js'

class FakeLogger implements IScopedLogger {
  readonly debug = vi.fn<(message: string, extras?: LogExtras) => void>()
  readonly info = vi.fn<(message: string, extras?: LogExtras) => void>()
  readonly warn = vi.fn<(message: string, extras?: LogExtras) => void>()
  readonly error = vi.fn<(message: string, extras?: LogExtras) => void>()
  child(_scope: string): IScopedLogger {
    return this
  }
  withTags(_tags: LogTags): IScopedLogger {
    return this
  }
}

function logger(): FakeLogger {
  return new FakeLogger()
}

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

let still: Buffer
let gif: Buffer
const reads = { count: 0 }

beforeAll(async () => {
  still = await sharp({
    create: { width: 800, height: 400, channels: 3, background: { r: 200, g: 30, b: 30 } },
  })
    .jpeg({ quality: 100 })
    .toBuffer()
  // Three distinct 300x150 frames joined into one animated GIF.
  const frames = await Promise.all(
    [10, 120, 230].map((r) =>
      sharp({
        create: { width: 300, height: 150, channels: 3, background: { r, g: 50, b: 50 } },
      })
        .png()
        .toBuffer(),
    ),
  )
  gif = await sharp(frames, { join: { animated: true } })
    .gif({ delay: [100, 100, 100] })
    .toBuffer()
})

interface Answer {
  status: number
  body: Buffer
  headers: Record<string, string | string[] | undefined>
}

async function call(method: string, path: string, user = 'ann'): Promise<Answer> {
  return send(method, path, handlerOf(), user)
}

let sharedHandler: ReturnType<typeof createDeliveryMediaHandler> | null = null
function handlerOf(): ReturnType<typeof createDeliveryMediaHandler> {
  sharedHandler ??= makeHandler()
  return sharedHandler
}

function makeHandler(
  resize?: ResizeFn,
  log: IScopedLogger = logger(),
): ReturnType<typeof createDeliveryMediaHandler> {
  const index = new NcDeliveryIndex()
  index.register({
    deliveryId: 'd2',
    ownerUserId: 'ann',
    cameraDeviceId: 12,
    media: [
      { kind: 'still', artifactId: 'a-still' },
      { kind: 'still', artifactId: 'a-crop' },
    ],
  })
  index.register({
    deliveryId: 'd1',
    ownerUserId: 'ann',
    cameraDeviceId: 12,
    media: [
      { kind: 'still', artifactId: 'a-still' },
      { kind: 'gif', artifactId: 'a-gif' },
      { kind: 'clip', artifactId: 'a-clip' },
    ],
  })
  return createDeliveryMediaHandler({
    index,
    logger: log,
    ...(resize === undefined ? {} : { resize }),
    store: {
      read: async (id) => {
        reads.count += 1
        if (id === 'a-still' || id === 'a-crop') return { bytes: still, mime: 'image/jpeg' }
        if (id === 'a-gif') return { bytes: gif, mime: 'image/gif' }
        if (id === 'a-clip') return { bytes: Buffer.from('mp4-bytes'), mime: 'video/mp4' }
        return null
      },
      stat: async (id) => {
        if (id === 'a-still' || id === 'a-crop') {
          return { bytes: still.byteLength, mime: 'image/jpeg' }
        }
        if (id === 'a-gif') return { bytes: gif.byteLength, mime: 'image/gif' }
        if (id === 'a-clip') return { bytes: 9, mime: 'video/mp4' }
        return null
      },
    },
  })
}

async function send(
  method: string,
  path: string,
  handler: ReturnType<typeof createDeliveryMediaHandler>,
  user = 'ann',
): Promise<Answer> {
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  return new Promise((ok, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        headers: { [CALLER_USER_ID_HEADER]: user, [CALLER_DEVICE_BINDING_HEADER]: '60' },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          ok({ status: res.statusCode ?? 0, body: Buffer.concat(chunks), headers: res.headers }),
        )
      },
    )
    req.on('error', fail)
    req.end()
  })
}

describe('parseWidth', () => {
  it('reads a plain integer, clamps it, and calls anything else invalid', () => {
    expect(parseWidth('/d1/still')).toEqual({ kind: 'absent' })
    expect(parseWidth('/d1/still?w=200')).toEqual({ kind: 'width', px: 256 })
    expect(parseWidth('/d1/still?w=5')).toEqual({ kind: 'width', px: 64 })
    expect(parseWidth('/d1/still?w=99999')).toEqual({ kind: 'width', px: 1280 })
    for (const bad of ['w=', 'w=0', 'w=-3', 'w=12.5', 'w=abc', 'w=10&w=20', 'w=1e3']) {
      expect(parseWidth(`/d1/still?${bad}`)).toEqual({ kind: 'invalid' })
    }
  })
})

describe('delivery media width', () => {
  it('downsizes a still keeping the aspect, with the real content-length', async () => {
    const out = await call('GET', '/d1/still?w=200')
    expect(out.status).toBe(200)
    const meta = await sharp(out.body).metadata()
    expect(meta.width).toBe(256)
    expect(meta.height).toBe(128)
    expect(out.headers['content-length']).toBe(String(out.body.byteLength))
    expect(out.body.byteLength).toBeLessThan(still.byteLength)
  })

  it('never upscales: a source narrower than the ask goes out untouched, not re-encoded', async () => {
    const out = await call('GET', '/d1/still?w=1000')
    expect(out.status).toBe(200)
    expect(out.body.equals(still)).toBe(true)
    const small = await call('GET', '/d1/gif?w=1000')
    expect(small.body.equals(gif)).toBe(true)
  })

  it('clamps a tiny ask to 64 px', async () => {
    const out = await call('GET', '/d1/still?w=5')
    expect((await sharp(out.body).metadata()).width).toBe(64)
  })

  it('keeps a GIF animated when it shrinks it', async () => {
    const out = await call('GET', '/d1/gif?w=100')
    const meta = await sharp(out.body, { animated: true }).metadata()
    expect(out.headers['content-type']).toBe('image/gif')
    expect(meta.width).toBe(128)
    expect(meta.pages).toBe(3)
  })

  it('answers 400 for an invalid width, and ignores it on a clip', async () => {
    const bad = await call('GET', '/d1/still?w=banana')
    expect(bad.status).toBe(400)
    expect(JSON.parse(bad.body.toString())).toEqual({ reason: 'invalid-width' })
    const clip = await call('GET', '/d1/clip?w=100')
    expect(clip.status).toBe(200)
    expect(clip.body.toString()).toBe('mp4-bytes')
  })

  it('answers HEAD with the size and no body, from the shelf without reading the file', async () => {
    reads.count = 0
    const out = await call('HEAD', '/d1/still')
    expect(out.status).toBe(200)
    expect(out.body.byteLength).toBe(0)
    expect(out.headers['content-length']).toBe(String(still.byteLength))
    expect(reads.count).toBe(0)
  })

  it('answers HEAD of a resized still with the resized length', async () => {
    const get = await call('GET', '/d1/still?w=300')
    const head = await call('HEAD', '/d1/still?w=300')
    expect(head.body.byteLength).toBe(0)
    expect(head.headers['content-length']).toBe(String(get.body.byteLength))
  })
})

describe('derived media cache', () => {
  const resized = (text: string): CachedOutcome => ({
    kind: 'resized',
    media: { bytes: Buffer.from(text), mime: 'image/jpeg' },
  })

  it('is keyed on the width and bounded, an unchanged outcome included', () => {
    const cache = new DerivedMediaCache()
    cache.set('a', 200, resized('x'))
    cache.set('u', 200, { kind: 'unchanged' })
    expect(cache.get('a', 200)).toEqual(resized('x'))
    expect(cache.get('u', 200)).toEqual({ kind: 'unchanged' })
    expect(cache.get('a', 300)).toBeUndefined()
    for (let i = 0; i < 100; i += 1) cache.set(`k${i}`, 64, resized('y'))
    expect(cache.size()).toBeLessThanOrEqual(64)
  })
})

/** A resize that counts its calls and can be held open to overlap requests. */
function spyResize(hold?: Promise<void>): {
  fn: ResizeFn
  calls: number[]
  running: { peak: number }
} {
  const calls: number[] = []
  const running = { now: 0, peak: 0 }
  const fn: ResizeFn = async (source, mime, width) => {
    calls.push(width)
    running.now += 1
    running.peak = Math.max(running.peak, running.now)
    if (hold !== undefined) await hold
    running.now -= 1
    return resizeToWidth(source, mime, width)
  }
  return { fn, calls, running }
}

describe('the width ladder, single-flight, cache and limiter', () => {
  it('snaps an ask UP the ladder: 200 is 256, 257 is 320, 1000 is 1280', () => {
    expect(parseWidth('/x?w=64')).toEqual({ kind: 'width', px: 64 })
    expect(parseWidth('/x?w=65')).toEqual({ kind: 'width', px: 96 })
    expect(parseWidth('/x?w=200')).toEqual({ kind: 'width', px: 256 })
    expect(parseWidth('/x?w=257')).toEqual({ kind: 'width', px: 320 })
    expect(parseWidth('/x?w=961')).toEqual({ kind: 'width', px: 1280 })
  })

  it('answers the snapped width, and two nearby asks are one copy', async () => {
    const spy = spyResize()
    const handler = makeHandler(spy.fn)
    const a = await send('GET', '/d1/still?w=200', handler)
    const b = await send('GET', '/d1/still?w=250', handler)
    expect((await sharp(a.body).metadata()).width).toBe(256)
    expect(b.body.equals(a.body)).toBe(true)
    expect(spy.calls).toEqual([256])
  })

  it('shares ONE resize between concurrent identical requests', async () => {
    let release: () => void = () => {}
    const spy = spyResize(new Promise<void>((ok) => (release = ok)))
    const handler = makeHandler(spy.fn)
    const first = send('GET', '/d1/still?w=200', handler)
    const second = send('GET', '/d1/still?w=200', handler)
    await new Promise((ok) => setTimeout(ok, 50))
    release()
    const [a, b] = await Promise.all([first, second])
    expect(spy.calls).toHaveLength(1)
    expect(a.body.equals(b.body)).toBe(true)
  })

  it('serves a repeat from the cache without resizing again, and caches the unchanged outcome too', async () => {
    const spy = spyResize()
    const handler = makeHandler(spy.fn)
    await send('GET', '/d1/still?w=200', handler)
    await send('GET', '/d1/still?w=200', handler)
    expect(spy.calls).toHaveLength(1)
    // The gif is 300 wide: a 1000 ask is unchanged, decoded once.
    await send('GET', '/d1/gif?w=1000', handler)
    const again = await send('GET', '/d1/gif?w=1000', handler)
    expect(spy.calls).toHaveLength(2)
    expect(again.body.equals(gif)).toBe(true)
  })

  it('runs at most two resizes at once; the rest wait', async () => {
    let release: () => void = () => {}
    const spy = spyResize(new Promise<void>((ok) => (release = ok)))
    const handler = makeHandler(spy.fn)
    const all = [64, 96, 128, 160, 192].map((w) => send('GET', `/d1/still?w=${w}`, handler))
    await new Promise((ok) => setTimeout(ok, 80))
    expect(spy.running.peak).toBe(MAX_CONCURRENT_RESIZES)
    release()
    const done = await Promise.all(all)
    expect(done.every((answer) => answer.status === 200)).toBe(true)
    expect(spy.calls).toHaveLength(5)
  })

  it('serves the original and logs when the resize fails, and does not cache the failure', async () => {
    const log = logger()
    let calls = 0
    const failing: ResizeFn = async (): Promise<ResizeOutcome> => {
      calls += 1
      return { kind: 'failed', error: 'boom' }
    }
    const handler = makeHandler(failing, log)
    const out = await send('GET', '/d1/still?w=200', handler)
    expect(out.body.equals(still)).toBe(true)
    expect(log.warn).toHaveBeenCalledWith(
      'delivery media resize failed: serving the original',
      expect.objectContaining({ tags: { deviceId: 60 } }),
    )
    await send('GET', '/d1/still?w=200', handler)
    expect(calls).toBe(2)
  })

  it('turns an EXIF-rotated picture upright before sizing it', async () => {
    const sideways = await sharp({
      create: { width: 800, height: 400, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const out = await resizeToWidth(sideways, 'image/jpeg', 256)
    expect(out.kind).toBe('resized')
    if (out.kind !== 'resized') return
    const meta = await sharp(out.media.bytes).metadata()
    // Orientation 6 shows it 400 wide by 800 tall: 256 wide, 512 tall.
    expect([meta.width, meta.height]).toEqual([256, 512])
  })
})

describe('crops and refusals', () => {
  it('applies w to a crop, the still/<n> index', async () => {
    const out = await call('GET', '/d2/still/1?w=200')
    expect(out.status).toBe(200)
    expect((await sharp(out.body).metadata()).width).toBe(256)
  })

  it('refuses HEAD of a non-owner and of an unknown delivery as GET does', async () => {
    for (const [path, user] of [
      ['/d1/still', 'bob'],
      ['/nope/still', 'ann'],
    ] as const) {
      const get = await call('GET', path, user)
      const head = await call('HEAD', path, user)
      expect(head.status).toBe(404)
      expect(head.status).toBe(get.status)
      expect(head.headers['content-length']).toBe(get.headers['content-length'])
    }
  })
})
