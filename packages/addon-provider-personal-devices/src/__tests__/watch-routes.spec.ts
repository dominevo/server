/**
 * The watch HTTP surface (planning#1282): the public `watch/pair` route answers the contract's
 * shapes, and the two watch-only planes accept a credential bound to a watch only.
 *
 * Disarm checks:
 *   - answer 400 for a malformed pair body → "every refusal is 401 invalid" fails;
 *   - drop the `kind !== 'watch'` test in `watchCallerOf` → "a phone credential is refused" fails;
 *   - drop the owner comparison → "a credential of another user" fails;
 */
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddonHttpReply, AddonHttpRequest, PersonalDeviceKind } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { PersonalDeviceHandle } from '../personal-device-ports.js'
import { createWatchPlaneHandler, pairRoutes, type WatchPlaneDeps } from '../watch/watch-routes.js'

const logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

const PAIR_BODY = {
  grant: 'dwp_abc',
  installationId: 'w',
  name: 'Watch',
  model: 'm',
  osName: 'watchOS',
  osVersion: '11',
  appVersion: '1',
}

interface Replied {
  status: number
  body: unknown
  headers: Record<string, string>
}

function pairReply(): { reply: AddonHttpReply; out: Replied } {
  const out: Replied = { status: 0, body: undefined, headers: {} }
  const reply: AddonHttpReply = {
    status(code) {
      out.status = code
      return reply
    },
    code(code) {
      out.status = code
      return reply
    },
    send(data) {
      out.body = data
    },
    redirect() {},
    header(name, value) {
      out.headers[name] = value
      return reply
    },
    type() {
      return reply
    },
  }
  return { reply, out }
}

async function pair(
  redeem: () => Promise<
    | { status: 'paired'; result: Record<string, unknown> }
    | { status: 'invalid' }
    | { status: 'failed' }
  >,
  body: unknown,
): Promise<Replied> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the route only reads redeem
  const service = { redeem } as never
  const [route] = pairRoutes({ logger, service })
  if (route === undefined) throw new Error('no route')
  const { reply, out } = pairReply()
  const request: AddonHttpRequest = { params: {}, query: {}, body, headers: {} }
  await route.handler(request, reply)
  return out
}

describe('POST watch/pair', () => {
  it('is public, rate limited as an auth leg, at /watch/pair', () => {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- shape only
    const [route] = pairRoutes({ logger, service: { redeem: vi.fn() } as never })
    expect(route).toMatchObject({ method: 'POST', path: '/watch/pair', access: 'public', rateLimit: 'auth' })
  })

  it('answers 201 with the pairing result', async () => {
    const result = { deviceId: 5, hubId: 'h' }
    const out = await pair(async () => ({ status: 'paired', result }), PAIR_BODY)
    expect(out.status).toBe(201)
    expect(out.body).toEqual(result)
  })

  it('every refusal is 401 invalid, a malformed body included', async () => {
    const redeem = vi.fn(async () => ({ status: 'invalid' as const }))
    for (const body of [PAIR_BODY, { grant: 'x' }, null, 'text']) {
      const out = await pair(redeem, body)
      expect(out.status).toBe(401)
      expect(out.body).toEqual({ reason: 'invalid' })
    }
    expect(redeem).toHaveBeenCalledTimes(1)
  })

  it('an internal failure is 500 failed, never 401', async () => {
    const out = await pair(async () => ({ status: 'failed' }), PAIR_BODY)
    expect(out.status).toBe(500)
  })
})

function request(headers: Record<string, string>, body?: unknown, method = 'POST'): IncomingMessage {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  return Object.assign(stream, { headers, method }) as unknown as IncomingMessage // eslint-disable-line @typescript-eslint/consistent-type-assertions -- test double of the Node request
}

function response(): { res: ServerResponse; out: { status: number; body: unknown } } {
  const out = { status: 0, body: undefined as unknown }
  const res = {
    headersSent: false,
    writeHead(status: number) {
      out.status = status
    },
    end(text: string) {
      out.body = JSON.parse(text)
    },
  }
  return { res: res as unknown as ServerResponse, out } // eslint-disable-line @typescript-eslint/consistent-type-assertions -- test double of the Node response
}

function planeDeps(kinds: Record<number, PersonalDeviceKind>, owners: Record<number, string>) {
  const reported: unknown[] = []
  const deps: WatchPlaneDeps = {
    logger,
    service: {
      refresh: async (deviceId) => ({ status: 'fresh', expiresAt: 900 + deviceId }),
    },
    handle: (id) => {
      const kind = kinds[id]
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- only snapshot().kind is read
      return kind === undefined ? null : ({ snapshot: () => ({ kind }) } as unknown as PersonalDeviceHandle)
    },
    ownerOf: async (id) => owners[id] ?? null,
    report: async (input) => {
      reported.push(input)
      return { accepted: true }
    },
  }
  return { deps, reported }
}

const AS_WATCH = { 'x-dominevo-user-id': 'alice', 'x-dominevo-device-binding': '60' }

describe('the watch-only planes', () => {
  it('a phone credential is refused scope on both routes', async () => {
    const { deps } = planeDeps({ 7: 'phone', 60: 'watch' }, { 7: 'alice', 60: 'alice' })
    for (const route of ['credential', 'report'] as const) {
      const { res, out } = response()
      await createWatchPlaneHandler(route, deps)(
        request({ 'x-dominevo-user-id': 'alice', 'x-dominevo-device-binding': '7' }, {}),
        res,
      )
      expect(out).toEqual({ status: 403, body: { reason: 'scope' } })
    }
  })

  it('a credential of another user, or no device binding, is refused', async () => {
    const { deps } = planeDeps({ 60: 'watch' }, { 60: 'alice' })
    const attempts: Record<string, string>[] = [
      { 'x-dominevo-user-id': 'mallory', 'x-dominevo-device-binding': '60' },
      { 'x-dominevo-user-id': 'alice' },
    ]
    for (const headers of attempts) {
      const { res, out } = response()
      await createWatchPlaneHandler('credential', deps)(request(headers, {}), res)
      expect(out.status).toBe(403)
    }
  })

  it('refreshes its own credential under the rotation rules', async () => {
    const { deps } = planeDeps({ 60: 'watch' }, { 60: 'alice' })
    const { res, out } = response()
    await createWatchPlaneHandler('credential', deps)(request(AS_WATCH, {}), res)
    expect(out).toEqual({ status: 200, body: { rotated: false, expiresAt: 960 } })
  })

  it('reports for the bound watch, whatever the body says', async () => {
    const { deps, reported } = planeDeps({ 60: 'watch' }, { 60: 'alice' })
    const { res, out } = response()
    await createWatchPlaneHandler('report', deps)(
      request(AS_WATCH, { installationId: 'w', at: 5, battery: { level: 50, charging: false }, deviceId: 7 }),
      res,
    )
    expect(out).toEqual({ status: 200, body: { accepted: true } })
    expect(reported).toEqual([
      {
        deviceId: 60,
        installationId: 'w',
        at: 5,
        battery: { level: 50, charging: false },
        caller: { userId: 'alice', isAdmin: false },
      },
    ])
  })

  it('drops a location a watch sends, and answers a GET 405', async () => {
    const { deps, reported } = planeDeps({ 60: 'watch' }, { 60: 'alice' })
    const bad = response()
    await createWatchPlaneHandler('report', deps)(
      request(AS_WATCH, { installationId: 'w', at: 5, location: { latitude: 1, longitude: 1, fixAt: 1 } }),
      bad.res,
    )
    expect(bad.out.status).toBe(200)
    expect(JSON.stringify(reported)).not.toContain('latitude')
    const get = response()
    await createWatchPlaneHandler('report', deps)(request(AS_WATCH, undefined, 'GET'), get.res)
    expect(get.out.status).toBe(405)
  })
})
