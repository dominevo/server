/**
 * The linked devices of a notification (planning#1336, #1438): `GET controls/<dlv>` lists them for the
 * delivery's recipient with the phone's own device credential — no pass — for the delivery's whole
 * index lifetime. It answers `{deviceId, items, listedAt, version}`.
 *
 * The path names the delivery by its opaque reference only: the camera is resolved from the
 * index, and an old `<camera>/<id>` form is refused.
 *
 * Disarm: `POST` served again -> the 405 case fails; list for the path's camera instead of the
 * delivery's -> the camera case fails; skip the owner check -> the other-person case fails.
 */
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type CameraControlsListForResult,
  type DataPlaneHandler,
  type IScopedLogger,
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
  method: 'GET' | 'POST' = 'GET',
): Promise<{ status: number; body: Record<string, unknown> }> {
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const port = (server?.address() as AddressInfo).port
  const headers = { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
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

function setup() {
  clock.now = T0
  const index = new NcDeliveryIndex(() => clock.now)
  const ref = index.register({
    deliveryId: 'd1',
    ownerUserId: 'ann',
    cameraDeviceId: 12,
    media: [],
  })
  const minted: { cameraDeviceId: number; subjectUserId: string }[] = []
  const listed: { deviceId: number; userId: string }[] = []
  let listAnswer: CameraControlsListForResult = {
    status: 'ok',
    entries: [{ kind: 'action', actionId: 'a1', name: 'Gate', needsInput: false }],
    version: 'v1v1v1v1v1v',
  }
  const ports: NcLiveExchangePorts = {
    camera: async () => 'ok',
    publicBase: async () => 'https://hub.example.com',
    mint: async (input) => {
      minted.push(input)
      return { status: 'ok', token: 'tok', expiresAt: clock.now + 600_000, talk: false }
    },
    liveProtocol: async () => 'webrtc',
    liveProtocolDefault: async () => 'webrtc',
    listControls: async (deviceId, userId) => {
      listed.push({ deviceId, userId })
      return listAnswer
    },
  }
  const log = logger()
  return {
    ref,
    minted,
    listed,
    setList: (answer: CameraControlsListForResult) => {
      listAnswer = answer
    },
    log,
    controls: createControlsExchangeHandler({ index, ports, logger: log, now: () => clock.now }),
    live: createLiveExchangeHandler({ index, ports, logger: logger() }),
  }
}

describe('controls exchange', () => {
  it('names the attachment as controls/<dlv>, no camera and no internal id in it', () => {
    const w = setup()
    expect(controlsPathOf(w.ref)).toBe(`controls/${w.ref}`)
    // The reference is random base64url, so any short id can occur in it by chance:
    // the claim is its shape, an opaque token and nothing beside it.
    expect(controlsPathOf(w.ref)).toMatch(/^controls\/dlv_[\w-]{22}$/)
  })

  it('appends the version to the attachment path, and only when there is one', () => {
    const w = setup()
    expect(controlsPathOf(w.ref, 'abcdefghijk')).toBe(`controls/${w.ref}#abcdefghijk`)
    expect(controlsPathOf(w.ref)).toBe(`controls/${w.ref}`)
  })

  it('answers at 45 minutes, live and controls alike (one 24 h window)', async () => {
    const w = setup()
    clock.now = T0 + 45 * 60_000
    const live = await call(w.live, `/${w.ref}`, 'ann')
    expect(live.status).toBe(200)
    expect(live.body).toHaveProperty('embedUrl')
    const out = await call(w.controls, `/${w.ref}`, 'ann')
    expect(out.status).toBe(200)
    expect(out.body).toEqual({
      deviceId: 12,
      items: [{ kind: 'action', actionId: 'a1', name: 'Gate', needsInput: false }],
      listedAt: T0 + 45 * 60_000,
      version: 'v1v1v1v1v1v',
    })
  })

  it('lists for the recipient and the DELIVERY camera, and mints no pass', async () => {
    const w = setup()
    await call(w.controls, `/${w.ref}`, 'ann')
    expect(w.listed).toEqual([{ deviceId: 12, userId: 'ann' }])
    expect(w.minted).toEqual([])
  })

  it('refuses a POST: the pass route is gone', async () => {
    const w = setup()
    expect(await call(w.controls, `/${w.ref}`, 'ann', 'POST')).toEqual({
      status: 405,
      body: { reason: 'method-not-allowed' },
    })
    expect(w.listed).toEqual([])
  })

  it('names the recipient who may control nothing: 403 no-access', async () => {
    const w = setup()
    w.setList({ status: 'refused', reason: 'no-access' })
    expect(await call(w.controls, `/${w.ref}`, 'ann')).toEqual({
      status: 403,
      body: { reason: 'no-access' },
    })
  })

  it('a delivery registered on device 0 is unknown, never device 0 (planning#1442)', async () => {
    const w = setup()
    const index = new NcDeliveryIndex(() => clock.now)
    const ref = index.register({
      deliveryId: 'd0',
      ownerUserId: 'ann',
      cameraDeviceId: 0,
      media: [],
    })
    const log = logger()
    const ports: NcLiveExchangePorts = {
      camera: async () => 'ok',
      publicBase: async () => 'https://hub.example.com',
      mint: async (input) => {
        w.minted.push(input)
        return { status: 'ok', token: 'tok', expiresAt: clock.now + 600_000, talk: false }
      },
      liveProtocol: async () => 'webrtc',
      liveProtocolDefault: async () => 'webrtc',
      listControls: async () => ({ status: 'refused', reason: 'no-access' }),
    }
    for (const handler of [
      createControlsExchangeHandler({ index, ports, logger: log }),
      createLiveExchangeHandler({ index, ports, logger: log }),
    ]) {
      expect(await call(handler, `/${ref}`, 'ann')).toEqual({
        status: 404,
        body: { reason: 'unknown' },
      })
    }
    expect(w.minted).toEqual([])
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
    expect(w.listed).toEqual([])
  })

  it('refuses the old spelled forms, no translation: <camera>/<id> and a bare id', async () => {
    const w = setup()
    expect((await call(w.controls, '/12/d1', 'ann')).body).toEqual({ reason: 'unknown' })
    expect((await call(w.controls, '/d1', 'ann')).body).toEqual({ reason: 'unknown' })
    expect((await call(w.live, '/12/d1', 'ann')).body).toEqual({ reason: 'unknown' })
    expect(w.minted).toEqual([])
    expect(w.listed).toEqual([])
  })

  it('resolves the camera from the reference: the mint is for the delivery camera', async () => {
    const w = setup()
    await call(w.live, `/${w.ref}`, 'ann')
    expect(w.minted[0]?.cameraDeviceId).toBe(12)
  })
})
