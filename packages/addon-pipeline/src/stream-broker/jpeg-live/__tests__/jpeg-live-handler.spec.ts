import { createServer, type Server } from 'node:http'
import { connect } from 'node:net'
import type { DataPlaneHandler, IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../../stream-broker/egress-transcode-manager.js'
import { JpegFramePlane } from '../jpeg-frame-plane.js'
import { createJpegLiveHandler } from '../jpeg-live-handler.js'
import { JpegLiveRefusedError } from '../jpeg-live-errors.js'
import { buildJpegLiveLinkUrl, type JpegLiveLinkClaims } from '../jpeg-live-link.js'

const SECRET = 'a-secret-of-some-length'
const CLAIMS: JpegLiveLinkClaims = {
  deviceId: 101,
  slot: 'low',
  width: 320,
  fps: 2,
  liveIntent: false,
}
const jpeg = (fill: number): Buffer => Buffer.from([0xff, 0xd8, 0xff, fill, 0xff, 0xd9])

function logger(): IScopedLogger {
  const log: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
    withTags: () => log,
  }
  return log
}

function url(claims: JpegLiveLinkClaims = CLAIMS, extra = '', expMs = Date.now() + 60_000): string {
  return (
    buildJpegLiveLinkUrl({ routePrefix: '', claims, secret: SECRET, expMs }).replace(/^\//, '/') +
    extra
  )
}

interface Reply {
  status: number
  headers: Headers
  body: Buffer | null
}

const servers: Server[] = []

/** The handler behind a REAL http server: no hand-made request or response. */
async function get(
  handler: DataPlaneHandler,
  target: string,
  headers: Record<string, string> = {},
): Promise<Reply> {
  const server = createServer((req, res) => {
    void handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const response = await fetch(`http://127.0.0.1:${String(port)}${target}`, { headers })
  const bytes = Buffer.from(await response.arrayBuffer())
  return {
    status: response.status,
    headers: response.headers,
    body: bytes.length > 0 ? bytes : null,
  }
}

/** Serves `handler` and returns the absolute url for a handler-relative target. */
async function baseUrl(handler: DataPlaneHandler, target: string): Promise<string> {
  const server = createServer((req, res) => {
    void handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return `http://127.0.0.1:${String(port)}${target}`
}

function setup(over: { acquire?: (r: JpegFrameRequest) => Promise<JpegFrameHandle> } = {}) {
  const plane = new JpegFramePlane()
  const acquire = vi.fn(
    over.acquire ??
      (async (request: JpegFrameRequest): Promise<JpegFrameHandle> => ({
        pipelineKey: `k:${String(request.deviceId)}`,
        plane,
      })),
  )
  const release = vi.fn(async () => undefined)
  const live = createJpegLiveHandler({
    logger: logger(),
    secret: async () => SECRET,
    acquire,
    release,
    longPollMs: 40,
    idleReleaseMs: 30,
  })
  return { live, plane, acquire, release }
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((r) => server.close(() => r()))),
  )
})

describe('jpeg live handler', () => {
  it('answers 404 for a forged signature and never acquires a producer', async () => {
    const { live, acquire } = setup()
    const reply = await get(live.handler, url().replace(/sig=[0-9a-f]+/, 'sig=00'))
    expect(reply.status).toBe(404)
    expect(acquire).not.toHaveBeenCalled()
  })

  it('returns the latest frame at once with an ETag carrying its sequence', async () => {
    const { live, plane } = setup()
    const frame = plane.publish(jpeg(1))
    const reply = await get(live.handler, url())
    expect(reply.status).toBe(200)
    expect(reply.headers.get('etag')).toBe(`"${String(frame.seq)}"`)
    expect(reply.headers.get('content-type')).toBe('image/jpeg')
    expect(reply.body).toEqual(jpeg(1))
  })

  it('long-polls: waits for the next frame after `after`, then returns that one', async () => {
    const { live, plane } = setup()
    const first = plane.publish(jpeg(1))
    const pending = get(live.handler, url(CLAIMS, `&after=${String(first.seq)}`))
    await new Promise((r) => setTimeout(r, 5))
    const second = plane.publish(jpeg(2))
    const reply = await pending
    expect(reply.status).toBe(200)
    expect(reply.headers.get('x-frame-seq')).toBe(String(second.seq))
    expect(second.seq).toBe(first.seq + 1)
    expect(reply.body).toEqual(jpeg(2))
  })

  it('answers 304 on the same ETag when no newer frame arrives', async () => {
    const { live, plane } = setup()
    const first = plane.publish(jpeg(1))
    const reply = await get(live.handler, url(), { 'if-none-match': `"${String(first.seq)}"` })
    expect(reply.status).toBe(304)
    expect(reply.body).toBeNull()
  })

  it('answers 204 to a poller that holds nothing when there is nothing yet', async () => {
    const { live } = setup()
    expect((await get(live.handler, url())).status).toBe(204)
  })

  it('shares ONE producer between two pollers', async () => {
    const { live, plane, acquire } = setup()
    plane.publish(jpeg(1))
    await Promise.all([get(live.handler, url()), get(live.handler, url())])
    expect(acquire).toHaveBeenCalledTimes(1)
    expect(live.leaseCount()).toBe(1)
  })

  it('releases the producer once nobody polls any more', async () => {
    const { live, plane, release } = setup()
    plane.publish(jpeg(1))
    await get(live.handler, url())
    expect(release).not.toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 120))
    expect(release).toHaveBeenCalledWith('k:101')
    expect(live.leaseCount()).toBe(0)
  })

  it('dispose releases every lease', async () => {
    const { live, plane, release } = setup()
    plane.publish(jpeg(1))
    await get(live.handler, url())
    await live.dispose()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('maps a battery refusal to 503 naming the reason, with no retry storm hint missing', async () => {
    const { live } = setup({
      acquire: async () => {
        throw new JpegLiveRefusedError(101, 'battery-asleep', 'asleep')
      },
    })
    const reply = await get(live.handler, url())
    expect(reply.status).toBe(503)
    expect(reply.headers.get('x-jpeg-live-refusal')).toBe('battery-asleep')
    expect(reply.headers.get('retry-after')).toBe('5')
    expect(live.leaseCount()).toBe(0)
  })

  it('maps a camera with no slot to 404', async () => {
    const { live } = setup({
      acquire: async () => {
        throw new JpegLiveRefusedError(101, 'no-source', 'none')
      },
    })
    expect((await get(live.handler, url())).status).toBe(404)
  })

  it('answers 503 and drops the lease when the producer ends mid-poll', async () => {
    const { live, plane, release } = setup()
    plane.publish(jpeg(1))
    const pending = get(live.handler, url(CLAIMS, `&after=${String(plane.latest()?.seq ?? 0)}`))
    await new Promise((r) => setTimeout(r, 5))
    plane.end('child died')
    const reply = await pending
    expect(reply.status).toBe(503)
    await new Promise((r) => setTimeout(r, 5))
    expect(release).toHaveBeenCalled()
  })

  it('answers the signature (404) BEFORE the method (405)', async () => {
    const { live } = setup()
    const forged = await fetch(
      await baseUrl(live.handler, '/101.jpg?slot=low&w=320&fps=2&exp=1&sig=00'),
      {
        method: 'POST',
      },
    )
    expect(forged.status).toBe(404)
    const signed = await fetch(await baseUrl(live.handler, url()), { method: 'POST' })
    expect(signed.status).toBe(405)
  })

  it('logs a refused link once per window, at debug, with no url and no signature', async () => {
    const log = logger()
    const live = createJpegLiveHandler({
      logger: log,
      secret: async () => SECRET,
      acquire: vi.fn(),
      release: vi.fn(async () => undefined),
    })
    for (let i = 0; i < 5; i += 1)
      await get(live.handler, '/101.jpg?slot=low&w=320&fps=2&exp=1&sig=deadbeef')
    const calls = vi.mocked(log.debug).mock.calls.filter(([m]) => m === 'jpeg live: link refused')
    expect(calls).toHaveLength(1)
    expect(JSON.stringify(calls)).not.toMatch(/deadbeef|sig=|101\.jpg/)
  })

  it('names capacity as a typed 503 with Retry-After', async () => {
    const { live } = setup({
      acquire: async () => {
        throw new JpegLiveRefusedError(101, 'capacity', 'full')
      },
    })
    const reply = await get(live.handler, url())
    expect(reply.status).toBe(503)
    expect(reply.headers.get('x-jpeg-live-refusal')).toBe('capacity')
    expect(reply.headers.get('retry-after')).toBe('5')
  })

  it('a client that aborts during the long poll frees its parked waiter at once and logs the abort', async () => {
    const log = logger()
    const plane = new JpegFramePlane()
    const first = plane.publish(jpeg(1))
    const live = createJpegLiveHandler({
      logger: log,
      secret: async () => SECRET,
      acquire: async () => ({ pipelineKey: 'k:101', plane }),
      release: vi.fn(async () => undefined),
      longPollMs: 5_000,
      idleReleaseMs: 60_000,
    })
    const target = await baseUrl(live.handler, url(CLAIMS, `&after=${String(first.seq)}`))
    const controller = new AbortController()
    const request = fetch(target, { signal: controller.signal }).catch(() => null)
    for (let i = 0; i < 100 && plane.waiterCount === 0; i += 1)
      await new Promise((r) => setTimeout(r, 2))
    expect(plane.waiterCount).toBe(1)
    controller.abort()
    await request
    for (let i = 0; i < 100 && plane.waiterCount > 0; i += 1)
      await new Promise((r) => setTimeout(r, 2))
    expect(plane.waiterCount).toBe(0)
    expect(log.debug).toHaveBeenCalledWith(
      'jpeg live: request answered',
      expect.objectContaining({
        tags: { deviceId: 101 },
        meta: expect.objectContaining({ outcome: 'abort' }),
      }),
    )
    await live.dispose()
  })

  it('logs each answered request once, with its outcome, at debug', async () => {
    const log = logger()
    const plane = new JpegFramePlane()
    const frame = plane.publish(jpeg(1))
    const live = createJpegLiveHandler({
      logger: log,
      secret: async () => SECRET,
      acquire: async () => ({ pipelineKey: 'k:101', plane }),
      release: vi.fn(async () => undefined),
      longPollMs: 20,
      idleReleaseMs: 60_000,
    })
    await get(live.handler, url())
    await get(live.handler, url(), { 'if-none-match': `"${String(frame.seq)}"` })
    const outcomes = vi
      .mocked(log.debug)
      .mock.calls.filter(([m]) => m === 'jpeg live: request answered')
      .map(([, ctx]) => ctx?.meta?.['outcome'])
    expect(outcomes).toEqual(['frame', '304'])
    await live.dispose()
  })

  it('destroys a peer that does not drain a frame within the write deadline, and logs it', async () => {
    const log = logger()
    const plane = new JpegFramePlane()
    plane.publish(Buffer.alloc(24 * 1024 * 1024, 7))
    const live = createJpegLiveHandler({
      logger: log,
      secret: async () => SECRET,
      acquire: async () => ({ pipelineKey: 'k:101', plane }),
      release: vi.fn(async () => undefined),
      writeDeadlineMs: 80,
      idleReleaseMs: 60_000,
    })
    const server = createServer((req, res) => void live.handler(req, res))
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    const socket = connect(port, '127.0.0.1')
    socket.pause()
    socket.write(`GET ${url()} HTTP/1.1\r\nHost: x\r\n\r\n`)
    for (let i = 0; i < 200; i += 1) {
      if (vi.mocked(log.warn).mock.calls.some(([m]) => m === 'jpeg live: peer did not drain')) break
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(log.warn).toHaveBeenCalledWith(
      'jpeg live: peer did not drain',
      expect.objectContaining({ tags: { deviceId: 101 } }),
    )
    socket.destroy()
    await live.dispose()
  })
})
