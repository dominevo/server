/**
 * The linked devices of a notification (planning#1336): `controls/<dlv>` mints a
 * controls-only pass for the delivery's whole index lifetime, as the live route now does.
 *
 * The path names the delivery by its opaque reference only: the camera is resolved from the
 * index, and an old `<camera>/<id>` form is refused.
 *
 * Disarm: give the live route its own 30 min age check -> the 45 min case answers 410; mint
 * without `controlsOnly` -> the minted input case fails.
 */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
  type LiveViewMintInput,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DELIVERY_INDEX_TTL_MS, NcDeliveryIndex } from '../delivery-index.js'
import {
  controlsPathOf,
  createControlsExchangeHandler,
  createLiveExchangeHandler,
  type NcLiveExchangePorts,
} from '../live-exchange-plane.js'

const T0 = 1_800_000_000_000
const clock = { now: T0 }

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
  path: string,
  userId: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  const headers = { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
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

function setup() {
  clock.now = T0
  const index = new NcDeliveryIndex(() => clock.now)
  const ref = index.register({ deliveryId: 'd1', ownerUserId: 'ann', cameraDeviceId: 12, media: [] })
  const minted: LiveViewMintInput[] = []
  const ports: NcLiveExchangePorts = {
    camera: async () => 'ok',
    publicBase: async () => 'https://hub.example.com',
    mint: async (input) => {
      minted.push(input)
      return { status: 'ok', shareToken: 'tok', expiresAt: clock.now + 600_000, talk: false }
    },
  }
  const log = logger()
  return {
    ref,
    minted,
    log,
    controls: createControlsExchangeHandler({ index, ports, logger: log }),
    live: createLiveExchangeHandler({ index, ports, logger: logger() }),
  }
}

describe('controls exchange', () => {
  it('names the attachment as controls/<dlv>, no camera and no internal id in it', () => {
    const w = setup()
    expect(controlsPathOf(w.ref)).toBe(`controls/${w.ref}`)
    expect(controlsPathOf(w.ref)).not.toContain('12')
    expect(controlsPathOf(w.ref)).not.toContain('d1')
  })

  it('answers at 45 minutes, live and controls alike (one 24 h window)', async () => {
    const w = setup()
    clock.now = T0 + 45 * 60_000
    const live = await call(w.live, `/${w.ref}`, 'ann')
    expect(live.status).toBe(200)
    expect(live.body).toHaveProperty('embedUrl')
    const out = await call(w.controls, `/${w.ref}`, 'ann')
    expect(out.status).toBe(200)
    expect(out.body).toMatchObject({ shareToken: 'tok', deviceId: 12 })
    expect(out.body).not.toHaveProperty('embedUrl')
  })

  it('mints a controls-only pass: controlsOnly, no talk', async () => {
    const w = setup()
    await call(w.controls, `/${w.ref}`, 'ann')
    expect(w.minted).toEqual([
      { cameraDeviceId: 12, subjectUserId: 'ann', talk: false, controlsOnly: true },
    ])
  })

  it('refuses past the delivery index lifetime (24 h)', async () => {
    const w = setup()
    clock.now = T0 + DELIVERY_INDEX_TTL_MS + 1
    expect(await call(w.controls, `/${w.ref}`, 'ann')).toEqual({
      status: 404,
      body: { reason: 'expired' },
    })
  })

  it('refuses another person as unknown, logged not-owner with the camera', async () => {
    const w = setup()
    expect(await call(w.controls, `/${w.ref}`, 'bob')).toEqual({
      status: 404,
      body: { reason: 'unknown' },
    })
    expect(w.log.info).toHaveBeenCalledWith(
      'controls exchange refused',
      expect.objectContaining({
        tags: { deviceId: 12 },
        meta: expect.objectContaining({ reason: 'not-owner' }),
      }),
    )
    expect(w.minted).toEqual([])
  })

  it('refuses the old spelled forms, no translation: <camera>/<id> and a bare id', async () => {
    const w = setup()
    expect((await call(w.controls, '/12/d1', 'ann')).body).toEqual({ reason: 'unknown' })
    expect((await call(w.controls, '/d1', 'ann')).body).toEqual({ reason: 'unknown' })
    expect((await call(w.live, '/12/d1', 'ann')).body).toEqual({ reason: 'unknown' })
    expect(w.minted).toEqual([])
  })

  it('resolves the camera from the reference: the mint is for the delivery camera', async () => {
    const w = setup()
    await call(w.live, `/${w.ref}`, 'ann')
    expect(w.minted[0]?.cameraDeviceId).toBe(12)
  })
})
