/**
 * The live exchange names the rule's live transport (planning#1359): the `hls` block is present
 * only when the rule said `hls`, and `embedUrl` is always there as the WebRTC fallback.
 *
 * Disarm: drop the `liveTransport` read in the exchange (always answer webrtc) -> the hls case fails;
 * answer `hls` unconditionally -> the absent and webrtc cases fail.
 */
import { createServer, request, type Server } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type DataPlaneHandler,
  type IScopedLogger,
  type LogTags,
  type NcRule,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { mediaPolicyFields } from '../build-entries.js'
import { type DeliveryRegistration, NcDeliveryIndex } from '../delivery-index.js'
import {
  createControlsExchangeHandler,
  createLiveExchangeHandler,
  type NcLiveExchangePorts,
} from '../live-exchange-plane.js'

const T0 = 1_800_000_000_000

class SilentLogger implements IScopedLogger {
  debug(): void {}
  info(): void {}
  warn(): void {}
  error(): void {}
  child(): IScopedLogger {
    return this
  }
  withTags(_tags: LogTags): IScopedLogger {
    return this
  }
}

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

async function exchange(
  records: readonly DeliveryRegistration[],
  create: typeof createLiveExchangeHandler = createLiveExchangeHandler,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const index = new NcDeliveryIndex(() => T0)
  let ref = ''
  for (const record of records) ref = index.register(record)
  const ports: NcLiveExchangePorts = {
    camera: async () => 'ok',
    publicBase: async () => 'https://hub.example.com',
    mint: async () => ({
      status: 'ok',
      token: 'tok',
      expiresAt: T0 + 600_000,
      talk: false,
    }),
    liveProtocol: async () => 'webrtc',
    liveProtocolDefault: async () => 'webrtc',
    listControls: async () => ({ status: 'ok', entries: [], version: 'v1v1v1v1v1v' }),
  }
  const handler: DataPlaneHandler = create({
    index,
    ports,
    logger: new SilentLogger(),
  })
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const address = server?.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const headers = {
    [CALLER_USER_ID_HEADER]: 'ann',
    [CALLER_DEVICE_BINDING_HEADER]: '7',
  }
  return new Promise((ok, fail) => {
    const req = request(
      { host: '127.0.0.1', port, path: `/${ref}`, method: 'GET', headers },
      (res) => {
        let text = ''
        res.on('data', (c) => {
          text += String(c)
        })
        res.on('end', () => ok({ status: res.statusCode ?? 0, body: JSON.parse(text) }))
      },
    )
    req.on('error', fail)
    req.end()
  })
}

const BASE: DeliveryRegistration = {
  deliveryId: 'd1',
  ownerUserId: 'ann',
  cameraDeviceId: 12,
  media: [],
}

describe('live exchange: transport', () => {
  it('answers hls with the session path and the rule profile, and keeps embedUrl', async () => {
    const out = await exchange([{ ...BASE, liveTransport: 'hls', liveProfile: 'mid' }])
    expect(out.status).toBe(200)
    expect(out.body['liveTransport']).toBe('hls')
    expect(out.body['hls']).toEqual({
      sessionPath: '/addon/stream-broker/live-hls/12/session',
      profile: 'mid',
    })
    expect(out.body['embedUrl']).toEqual(expect.stringContaining('devices=12'))
  })

  it('answers the default profile when an hls rule named none', async () => {
    const out = await exchange([{ ...BASE, liveTransport: 'hls' }])
    expect(out.body['hls']).toEqual({
      sessionPath: '/addon/stream-broker/live-hls/12/session',
      profile: 'low',
    })
  })

  it('carries no hls block for an explicit webrtc or an absent transport', async () => {
    const webrtc = await exchange([{ ...BASE, liveTransport: 'webrtc', liveProfile: 'high' }])
    expect(webrtc.body['liveTransport']).toBe('webrtc')
    expect(webrtc.body).not.toHaveProperty('hls')
    const absent = await exchange([BASE])
    expect(absent.body['liveTransport']).toBe('webrtc')
    expect(absent.body).not.toHaveProperty('hls')
    expect(absent.body['embedUrl']).toEqual(expect.stringContaining('devices=12'))
  })

  it('the controls exchange never names a transport, even for an hls delivery', async () => {
    const out = await exchange(
      [{ ...BASE, liveTransport: 'hls', liveProfile: 'mid' }],
      createControlsExchangeHandler,
    )
    expect(out.status).toBe(200)
    expect(out.body).not.toHaveProperty('liveTransport')
    expect(out.body).not.toHaveProperty('hls')
    expect(out.body).not.toHaveProperty('embedUrl')
  })

  it('keeps the transport when the controls reference registers the same delivery after', async () => {
    const out = await exchange([{ ...BASE, liveTransport: 'hls', liveProfile: 'mid' }, { ...BASE }])
    expect(out.body['liveTransport']).toBe('hls')
  })
})

describe('the rule fields reach the row', () => {
  const rule: NcRule = {
    id: 'r1',
    name: 'rule',
    enabled: true,
    delivery: 'immediate',
    conditions: {},
    targets: [],
    media: {
      live: true,
      liveTransport: 'hls',
      liveProfile: 'high',
    },
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'test',
    createdAt: 0,
    updatedAt: 0,
    disabledTargetIds: [],
  }

  it('freezes an explicit choice and nothing for an absent one', () => {
    const frozen = mediaPolicyFields(rule, undefined)
    expect([frozen.mediaLiveTransport, frozen.mediaLiveProfile]).toEqual(['hls', 'high'])
    const plain = mediaPolicyFields({ ...rule, media: { live: true } }, undefined)
    expect('mediaLiveTransport' in plain).toBe(false)
    expect('mediaLiveProfile' in plain).toBe(false)
  })
})
