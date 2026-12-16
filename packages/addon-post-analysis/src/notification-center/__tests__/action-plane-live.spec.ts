/**
 * The live-view exchange (planning#971, slice B): a notification's `LIVE_GRANT:` link, POSTed
 * once, answers the page to load and a watch-only token. The error table is the viewer's
 * contract (status + `{ error }`); a bad signature is a flat 404.
 *
 * Disarm: claim before the camera check -> the "not spent" cases fail; let a GET claim ->
 * the 405 case fails.
 */
import type { ServerResponse } from 'node:http'
import type { IScopedLogger, LiveViewMintResult } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { NcActionPlane, type NcLiveViewPorts } from '../action-plane.js'
import { NcActionTokenRegistry, type NcLiveViewGrant, signActionToken } from '../action-token.js'
import { LIVE_VIEW_EMBED_PATH, buildLiveEmbedUrl } from '../live-view-grant.js'

const SECRET = 'per-install'
const NOW = 1_000_000
const GRANT_ID = 'live-abc'

function fakeRes(): { res: ServerResponse; out: { status: number; body: string } } {
  const out = { status: 0, body: '' }
  const res = {
    writeHead: (status: number) => {
      out.status = status
    },
    end: (body: string) => {
      out.body = body
    },
  }
  // The handler uses only writeHead/end — documented type boundary.
  return { res: res as unknown as ServerResponse, out }
}

function logger(): IScopedLogger {
  const fn = vi.fn()
  return {
    info: fn,
    warn: fn,
    error: fn,
    debug: fn,
    child: () => logger(),
  } as unknown as IScopedLogger
}

const grant = (over: Partial<NcLiveViewGrant> = {}): NcLiveViewGrant => ({
  kind: 'live-view',
  id: GRANT_ID,
  deviceId: 12,
  userId: 'u-alice',
  notificationId: 'n1',
  actionId: 'live',
  expiresAt: NOW + 30 * 60_000,
  ...over,
})

function url(
  id = GRANT_ID,
  exp = NOW + 30 * 60_000,
  sig = signActionToken(SECRET, id, exp),
): string {
  return `/addon/x/nc-action/${id}?exp=${exp}&sig=${sig}`
}

const OK: LiveViewMintResult = { status: 'ok', shareToken: 'tok-secret', expiresAt: NOW + 600_000 }

function setup(over: Partial<NcLiveViewPorts> = {}, put: NcLiveViewGrant | null = grant()) {
  const registry = new NcActionTokenRegistry(() => NOW)
  if (put !== null) registry.put(put)
  const mint = vi.fn(async () => OK)
  const ports: NcLiveViewPorts = {
    camera: async () => 'ok',
    publicBase: async () => 'https://hub.example.com',
    mint,
    ...over,
  }
  const run = vi.fn(async () => undefined)
  const plane = new NcActionPlane({
    registry,
    secret: SECRET,
    logger: logger(),
    run,
    liveView: ports,
    now: () => NOW,
  })
  return { plane, registry, mint, run }
}

async function call(plane: NcActionPlane, method: string, path = url()) {
  const { res, out } = fakeRes()
  await plane.handler({ url: path, method } as never, res)
  return { status: out.status, body: out.body.startsWith('{') ? JSON.parse(out.body) : out.body }
}

describe('live-view exchange', () => {
  it('a POST answers the embed url, the token and its expiry; the second POST is 410 already-used', async () => {
    const { plane, mint, run } = setup()
    const first = await call(plane, 'POST')
    expect(first.status).toBe(200)
    expect(first.body).toEqual({
      embedUrl:
        'https://hub.example.com/viewer/dominevo/embed/index.html?mode=grid&v=1&devices=12&layout=auto&q=auto&names=0&chrome=watch',
      shareToken: 'tok-secret',
      expiresAt: NOW + 600_000,
      hubBase: 'https://hub.example.com',
      deviceId: 12,
    })
    expect(mint).toHaveBeenCalledWith({ cameraDeviceId: 12, subjectUserId: 'u-alice' })
    expect(run).not.toHaveBeenCalled()
    expect(await call(plane, 'POST')).toEqual({ status: 410, body: { error: 'already-used' } })
    expect(mint).toHaveBeenCalledTimes(1)
  })

  it('a GET is 405 and leaves the grant claimable', async () => {
    const { plane } = setup()
    expect(await call(plane, 'GET')).toEqual({ status: 405, body: { error: 'method-not-allowed' } })
    expect((await call(plane, 'POST')).status).toBe(200)
  })

  it('a bad signature is a flat 404 with no reason', async () => {
    const { plane, mint } = setup()
    const res = await call(plane, 'POST', url(GRANT_ID, NOW + 60_000, 'deadbeef'))
    expect(res.status).toBe(404)
    expect(typeof res.body).toBe('string')
    expect(mint).not.toHaveBeenCalled()
  })

  it('an unknown or expired grant is 410 unknown / expired', async () => {
    const { plane } = setup({}, null)
    expect(await call(plane, 'POST')).toEqual({ status: 410, body: { error: 'unknown' } })
    const late = setup({}, grant({ expiresAt: NOW - 1 }))
    expect(await call(late.plane, 'POST')).toEqual({ status: 410, body: { error: 'expired' } })
  })

  it.each([
    ['camera-gone', 409],
    ['camera-disabled', 409],
  ] as const)('%s is refused on the peek and the grant is NOT spent', async (reason, status) => {
    let state: 'ok' | 'camera-gone' | 'camera-disabled' = reason
    const { plane, mint } = setup({ camera: async () => state })
    expect(await call(plane, 'POST')).toEqual({ status, body: { error: reason } })
    expect(mint).not.toHaveBeenCalled()
    state = 'ok'
    expect((await call(plane, 'POST')).status).toBe(200)
  })

  it('no public endpoint is 503 and the grant is NOT spent', async () => {
    let base: string | null = null
    const { plane } = setup({ publicBase: async () => base })
    expect(await call(plane, 'POST')).toEqual({
      status: 503,
      body: { error: 'no-public-endpoint' },
    })
    base = 'https://hub.example.com'
    expect((await call(plane, 'POST')).status).toBe(200)
  })

  it('a precondition read that throws is 503 unavailable and the grant is NOT spent', async () => {
    let fail = true
    const { plane } = setup({
      camera: async () => {
        if (fail) throw new Error('registry down')
        return 'ok'
      },
    })
    expect(await call(plane, 'POST')).toEqual({ status: 503, body: { error: 'unavailable' } })
    fail = false
    expect((await call(plane, 'POST')).status).toBe(200)
  })

  it('a refused mint is 403 no-access and the grant IS spent', async () => {
    const { plane } = setup({ mint: async () => ({ status: 'refused', reason: 'no-access' }) })
    expect(await call(plane, 'POST')).toEqual({ status: 403, body: { error: 'no-access' } })
    expect(await call(plane, 'POST')).toEqual({ status: 410, body: { error: 'already-used' } })
  })

  it('a mint that throws is 503 mint-failed and the grant IS spent', async () => {
    const { plane } = setup({
      mint: async () => {
        throw new Error('hub down')
      },
    })
    expect(await call(plane, 'POST')).toEqual({ status: 503, body: { error: 'mint-failed' } })
    expect(await call(plane, 'POST')).toEqual({ status: 410, body: { error: 'already-used' } })
  })

  it('the token never reaches a log line', async () => {
    const lines: unknown[] = []
    const spy = vi.fn((...args: unknown[]) => lines.push(args))
    const registry = new NcActionTokenRegistry(() => NOW)
    registry.put(grant())
    const plane = new NcActionPlane({
      registry,
      secret: SECRET,
      logger: {
        info: spy,
        warn: spy,
        error: spy,
        debug: spy,
        child: () => logger(),
      } as unknown as IScopedLogger,
      run: async () => undefined,
      liveView: {
        camera: async () => 'ok',
        publicBase: async () => 'https://h.example.com',
        mint: async () => OK,
      },
      now: () => NOW,
    })
    await call(plane, 'POST')
    expect(JSON.stringify(lines)).not.toContain('tok-secret')
    expect(JSON.stringify(lines)).toContain('"deviceId":12')
  })
})

describe('the embed url', () => {
  it('pins the viewer path and the query the contract fixes', () => {
    expect(LIVE_VIEW_EMBED_PATH).toBe('/viewer/dominevo/embed/index.html')
    expect(buildLiveEmbedUrl('https://h.example.com/', 7)).toBe(
      'https://h.example.com/viewer/dominevo/embed/index.html?mode=grid&v=1&devices=7&layout=auto&q=auto&names=0&chrome=watch',
    )
  })
})
