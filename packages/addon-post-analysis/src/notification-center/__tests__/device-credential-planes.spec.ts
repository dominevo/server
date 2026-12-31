/**
 * The live view and the rule buttons of an app push, opened with the phone's device credential
 * (planning#1285 S3). Disarm: drop the owner check in the index and "another person" opens the
 * camera / runs the button; drop the code-belongs-to-delivery check and a foreign code runs;
 * drop the window check and a stale notification opens a camera.
 */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type NcActionGrant, NcActionTokenRegistry } from '../action-token.js'
import { DELIVERY_INDEX_TTL_MS, NcDeliveryIndex } from '../delivery-index.js'
import {
  createLiveExchangeHandler,
  livePathOf,
  type NcLiveExchangePorts,
} from '../live-exchange-plane.js'
import { createRuleActionHandler } from '../rule-action-plane.js'

const clock = { now: 1_800_000_000_000 }

function logger(): IScopedLogger & { info: ReturnType<typeof vi.fn> } {
  const l = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => l }
  return l as unknown as IScopedLogger & { info: ReturnType<typeof vi.fn> }
}

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

async function call(
  handler: DataPlaneHandler,
  method: string,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = ''
      res.on('data', (c) => {
        text += String(c)
      })
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: JSON.parse(text) }))
    })
    req.on('error', fail)
    req.end()
  })
}

const as = (userId: string, device = 7): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: userId,
  [CALLER_DEVICE_BINDING_HEADER]: String(device),
})

/** The reference of the delivery `seeded()` registered last. */
let REF = ''

function seeded(): NcDeliveryIndex {
  const index = new NcDeliveryIndex(() => clock.now)
  REF = index.register({
    deliveryId: 'd1',
    ownerUserId: 'ann',
    cameraDeviceId: 12,
    media: [],
    actionCodes: ['grant-a', 'grant-b'],
  })
  return index
}

describe('live view exchange', () => {
  const ports = (over: Partial<NcLiveExchangePorts> = {}): NcLiveExchangePorts => ({
    camera: async () => 'ok',
    publicBase: async () => 'https://hub.example.com',
    mint: async () => ({
      status: 'ok',
      token: 'tok',
      expiresAt: clock.now + 1000,
      talk: true,
    }),
    liveProtocol: async () => 'webrtc',
    liveProtocolDefault: async () => 'webrtc',
    listControls: async () => ({ status: 'ok', entries: [], version: 'v1v1v1v1v1v' }),
    ...over,
  })
  const handler = (index: NcDeliveryIndex, p = ports(), log = logger()) =>
    createLiveExchangeHandler({ index, ports: p, logger: log })

  it('names the live attachment by the opaque reference alone', () => {
    seeded()
    expect(livePathOf(REF)).toBe(`live/${REF}`)
    expect(livePathOf(REF)).toMatch(/^live\/dlv_[A-Za-z0-9_-]{22}$/)
  })

  it('opens the owner their own view, and answers what the signed exchange did', async () => {
    clock.now = 1_800_000_000_000
    const out = await call(handler(seeded()), 'GET', `/${REF}`, as('ann'))
    expect(out.status).toBe(200)
    expect(out.body).toMatchObject({
      token: 'tok',
      hubBase: 'https://hub.example.com',
      deviceId: 12,
      talk: true,
    })
    expect(String(out.body.embedUrl)).toContain('devices=12')
  })

  it('refuses another person not-owner, logged with the camera', async () => {
    const log = logger()
    const out = await call(handler(seeded(), ports(), log), 'GET', `/${REF}`, as('bob'))
    expect(out).toEqual({ status: 404, body: { reason: 'unknown' } })
    expect(log.info).toHaveBeenCalledWith(
      'live view exchange refused',
      expect.objectContaining({ tags: { deviceId: 12 } }),
    )
  })

  it('refuses an old path form, an unknown reference, a missing caller', async () => {
    const h = handler(seeded())
    expect((await call(h, 'GET', '/12/d1', as('ann'))).body).toEqual({ reason: 'unknown' })
    expect((await call(h, 'GET', '/d1', as('ann'))).body).toEqual({ reason: 'unknown' })
    expect((await call(h, 'GET', `/${REF.slice(0, -1)}x`, as('ann'))).body).toEqual({
      reason: 'unknown',
    })
    expect((await call(h, 'GET', `/${REF}`, {})).status).toBe(401)
    expect((await call(h, 'POST', `/${REF}`, as('ann'))).status).toBe(405)
  })

  it('refuses a stale delivery expired, and an unavailable camera by name', async () => {
    clock.now = 1_800_000_000_000
    const index = seeded()
    clock.now += DELIVERY_INDEX_TTL_MS + 1
    expect(await call(handler(index), 'GET', `/${REF}`, as('ann'))).toEqual({
      status: 404,
      body: { reason: 'expired' },
    })
    clock.now = 1_800_000_000_000
    const gone = handler(seeded(), ports({ camera: async () => 'camera-disabled' }))
    expect(await call(gone, 'GET', `/${REF}`, as('ann'))).toEqual({
      status: 409,
      body: { reason: 'camera-disabled' },
    })
    const noAccess = handler(
      seeded(),
      ports({ mint: async () => ({ status: 'refused', reason: 'no-access' }) }),
    )
    expect((await call(noAccess, 'GET', `/${REF}`, as('ann'))).status).toBe(403)
  })
})

describe('rule action by code', () => {
  function grant(id: string): NcActionGrant {
    return {
      kind: 'run-action',
      id,
      deviceId: 12,
      actionId: 'btn',
      ruleId: 'r',
      ruleName: 'R',
      runActionId: 'act',
      expiresAt: clock.now + 60_000,
    }
  }
  function world() {
    const registry = new NcActionTokenRegistry(() => clock.now)
    registry.put(grant('grant-a'))
    registry.put(grant('foreign'))
    const run = vi.fn(async (_grant: NcActionGrant) => undefined)
    const log = logger()
    const index = seeded()
    const h = createRuleActionHandler({ index, registry, run, logger: log })
    return { h, run, log }
  }

  it('runs the owner their own button once, then says already-used', async () => {
    clock.now = 1_800_000_000_000
    const { h, run } = world()
    expect(await call(h, 'POST', `/${REF}/grant-a`, as('ann'))).toEqual({
      status: 200,
      body: { ok: true },
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(await call(h, 'POST', `/${REF}/grant-a`, as('ann'))).toEqual({
      status: 409,
      body: { reason: 'already-used' },
    })
  })

  it('runs nothing for another person, or for a code the delivery never carried', async () => {
    const { h, run, log } = world()
    expect(await call(h, 'POST', `/${REF}/grant-a`, as('bob'))).toEqual({
      status: 404,
      body: { reason: 'unknown' },
    })
    expect((await call(h, 'POST', `/${REF}/foreign`, as('ann'))).body).toEqual({
      reason: 'unknown-action',
    })
    expect(run).not.toHaveBeenCalled()
    expect(log.info).toHaveBeenCalledWith(
      'rule action refused',
      expect.objectContaining({ tags: { deviceId: 12 } }),
    )
  })

  it('refuses the old action path with the internal delivery id, no translation', async () => {
    const { h, run } = world()
    expect(await call(h, 'POST', '/d1/grant-a', as('ann'))).toEqual({
      status: 404,
      body: { reason: 'unknown-action' },
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('logs the old-form refusal with the person and the phone credential, no camera to tag', async () => {
    const { h, log } = world()
    await call(h, 'POST', '/d1/grant-a', as('ann', 9))
    expect(log.info).toHaveBeenCalledWith(
      'rule action refused',
      expect.objectContaining({
        meta: expect.objectContaining({
          reason: 'unknown-action',
          userId: 'ann',
          credentialDeviceId: 9,
        }),
      }),
    )
  })

  it('a grant past its window is 410, an unminted carried code is 404', async () => {
    clock.now = 1_800_000_000_000
    const { h } = world()
    clock.now += 120_000
    expect((await call(h, 'POST', `/${REF}/grant-a`, as('ann'))).status).toBe(410)
    clock.now = 1_800_000_000_000
    expect((await call(h, 'POST', `/${REF}/grant-b`, as('ann'))).status).toBe(404)
  })
})
