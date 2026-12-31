/**
 * One live view per camera of a delivery (D1321): the exchange resolves each reference to its own
 * camera, among those offered to the caller, and has the right to see it judged on that camera.
 *
 * Disarm: mint for `record.cameraDeviceId` -> the second-camera cases fail; read the list of any
 * owner -> the group case fails; accept any extra segment -> the refusals fail.
 */
import { createServer, request, type Server } from 'node:http'
import { CALLER_DEVICE_BINDING_HEADER, CALLER_USER_ID_HEADER } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { type DeliveryRegistration, NcDeliveryIndex } from '../delivery-index.js'
import { PersistedDeliverySchema } from '../delivery-index-store.js'
import {
  createControlsExchangeHandler,
  createLiveExchangeHandler,
  livePathOf,
  type NcExchangeDeps,
} from '../live-exchange-plane.js'

const T0 = 1_800_000_000_000
const ONE: DeliveryRegistration = {
  deliveryId: 'd1',
  ownerUserId: 'u-one',
  cameraDeviceId: 101,
  liveCameras: { 'u-one': [101, 102] },
  media: [],
}
const TWO: DeliveryRegistration = {
  ...ONE,
  ownerUserId: 'u-two',
  liveCameras: { 'u-two': [102, 103] },
}

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

interface Answer {
  readonly status: number
  readonly deviceId: unknown
  readonly reason: unknown
  readonly asked: readonly number[]
}

interface Ask {
  readonly records?: readonly DeliveryRegistration[]
  readonly userId?: string
  readonly suffix?: string
  readonly controls?: boolean
  readonly hidden?: number
}

async function ask({
  records = [ONE, TWO],
  userId = 'u-one',
  suffix = '',
  controls = false,
  hidden,
}: Ask): Promise<Answer> {
  const index = new NcDeliveryIndex(() => T0)
  let ref = ''
  for (const record of records) ref = index.register(record)
  const asked: number[] = []
  const deps: NcExchangeDeps = {
    index,
    logger: makeSilentLogger(),
    ports: {
      camera: async () => 'ok',
      publicBase: async () => 'https://hub.example.com',
      mint: async ({ cameraDeviceId }) => {
        asked.push(cameraDeviceId)
        return cameraDeviceId === hidden
          ? { status: 'refused', reason: 'no-access' }
          : { status: 'ok', token: 'tok', expiresAt: T0 + 1, talk: false }
      },
      liveProtocol: async () => 'webrtc',
      liveProtocolDefault: async () => 'webrtc',
      listControls: async (deviceId) => {
        asked.push(deviceId)
        return { status: 'ok', entries: [], version: 'v' }
      },
    },
  }
  const handler = controls ? createControlsExchangeHandler(deps) : createLiveExchangeHandler(deps)
  const listening = createServer((req, res) => void handler(req, res))
  server = listening
  await new Promise<void>((ok) => listening.listen(0, '127.0.0.1', ok))
  const address = listening.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const headers = { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path: `/${ref}${suffix}`, headers }, (res) => {
      let text = ''
      res.on('data', (chunk) => {
        text += String(chunk)
      })
      res.on('end', () => {
        const body: { deviceId?: unknown; reason?: unknown } = JSON.parse(text)
        ok({ status: res.statusCode ?? 0, deviceId: body.deviceId, reason: body.reason, asked })
      })
    })
    req.on('error', fail)
    req.end()
  })
}

describe('live/<dlv>/<n>', () => {
  it('is spelled by its place, the first one in the form every app reads', () => {
    expect(livePathOf('dlv_x')).toBe('live/dlv_x')
    expect(livePathOf('dlv_x', 1)).toBe('live/dlv_x')
    expect(livePathOf('dlv_x', 2)).toBe('live/dlv_x/2')
  })

  it('opens the camera in that place, minted for it', async () => {
    expect(await ask({})).toMatchObject({ status: 200, deviceId: 101, asked: [101] })
    expect(await ask({ suffix: '/2' })).toMatchObject({ status: 200, deviceId: 102, asked: [102] })
  })

  it('reads the list of the caller, not of another owner of the delivery', async () => {
    expect(await ask({ userId: 'u-two' })).toMatchObject({ status: 200, deviceId: 102 })
    expect(await ask({ userId: 'u-two', suffix: '/2' })).toMatchObject({
      status: 200,
      deviceId: 103,
    })
  })

  it('refuses the camera its caller may not see, and still opens the other', async () => {
    const refused = await ask({ suffix: '/2', hidden: 102 })
    expect(refused).toMatchObject({ status: 403, reason: 'no-access' })
    expect(await ask({ hidden: 102 })).toMatchObject({ status: 200, deviceId: 101 })
  })

  it.each([
    '/1',
    '/3',
    '/0',
    '/10',
    '/102',
    '/x',
    '/2/2',
    '/toString',
  ])('answers unknown to %s, and mints nothing', async (suffix) => {
    expect(await ask({ suffix })).toMatchObject({ status: 404, reason: 'unknown', asked: [] })
  })

  it('of a delivery stored with one camera is that camera alone', async () => {
    const { liveCameras: _none, ...old } = ONE
    expect(await ask({ records: [old] })).toMatchObject({ status: 200, deviceId: 101 })
    expect(await ask({ records: [old], suffix: '/2' })).toMatchObject({ status: 404, asked: [] })
  })

  it('has no counterpart for the controls: they are the delivery’s camera', async () => {
    expect(await ask({ controls: true, userId: 'u-two' })).toMatchObject({
      status: 200,
      deviceId: 101,
    })
    expect(await ask({ controls: true, suffix: '/2' })).toMatchObject({ status: 404, asked: [] })
  })
})

describe('the cameras a delivery remembers', () => {
  it('are kept by a later registration that names none, and per owner', () => {
    const index = new NcDeliveryIndex(() => T0)
    index.register(ONE)
    index.register(TWO)
    const { liveCameras: _none, ...controls } = ONE
    const found = index.lookup(index.register(controls), 'u-one')
    expect(found.ok && found.record.liveCameras).toEqual({
      'u-one': [101, 102],
      'u-two': [102, 103],
    })
  })

  it('are stored with it, and a row stored before them still reads', () => {
    const { liveCameras, ...old } = ONE
    const row = (record: DeliveryRegistration) => ({
      record: { ...record, ref: new NcDeliveryIndex(() => T0).register(record) },
      owners: ['u-one'],
      registeredAt: T0,
      expiresAt: T0 + 1,
    })
    expect(PersistedDeliverySchema.parse(row(ONE)).record.liveCameras).toEqual(liveCameras)
    expect(PersistedDeliverySchema.parse(row(old)).record.liveCameras).toBeUndefined()
  })
})
