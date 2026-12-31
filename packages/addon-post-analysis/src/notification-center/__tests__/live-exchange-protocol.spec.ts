/**
 * `embedUrl` of `live/<dlv>` asks for the hub's protocol when the CALLING device chose it
 * (planning#1756), and nothing else of the answer changes.
 *
 * Disarm: never append -> the hub case fails; append always -> the webrtc cases fail; let the
 * failed read through -> "still answers" fails.
 */
import { createServer, request, type Server } from 'node:http'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NcDeliveryIndex } from '../delivery-index.js'
import { createLiveExchangeHandler, type NcLiveExchangePorts } from '../live-exchange-plane.js'

const T0 = 1_800_000_000_000

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

async function exchange(
  liveProtocol: NcLiveExchangePorts['liveProtocol'],
  bound = true,
  liveProtocolDefault: NcLiveExchangePorts['liveProtocolDefault'] = async () => 'webrtc',
): Promise<{ status: number; body: Record<string, unknown>; warned: string }> {
  const index = new NcDeliveryIndex(() => T0)
  const ref = index.register({
    deliveryId: 'd1',
    ownerUserId: 'ann',
    cameraDeviceId: 12,
    media: [],
  })
  const warn = vi.fn()
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  const handler = createLiveExchangeHandler({
    index,
    logger,
    ports: {
      camera: async () => 'ok',
      publicBase: async () => 'https://hub.example.com',
      mint: async () => ({ status: 'ok', token: 'tok', expiresAt: T0 + 600_000, talk: false }),
      listControls: async () => ({ status: 'ok', entries: [], version: 'v1v1v1v1v1v' }),
      liveProtocol,
      liveProtocolDefault,
    },
  })
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const address = server?.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const headers = {
    [CALLER_USER_ID_HEADER]: 'ann',
    ...(bound ? { [CALLER_DEVICE_BINDING_HEADER]: '7' } : {}),
  }
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path: `/${ref}`, headers }, (res) => {
      let text = ''
      res.on('data', (chunk) => {
        text += String(chunk)
      })
      res.on('end', () =>
        ok({
          status: res.statusCode ?? 0,
          body: JSON.parse(text),
          warned: JSON.stringify(warn.mock.calls),
        }),
      )
    })
    req.on('error', fail)
    req.end()
  })
}

describe('live exchange: the protocol the calling device chose', () => {
  it('appends live=hub for a device that says hub, and changes nothing else', async () => {
    const asked: number[] = []
    const plain = await exchange(async () => 'webrtc')
    server?.close()
    const hub = await exchange(async (deviceId) => {
      asked.push(deviceId)
      return 'hub'
    })
    expect(asked).toEqual([7])
    expect(hub.body['embedUrl']).toBe(`${String(plain.body['embedUrl'])}&live=hub`)
    expect({ ...hub.body, embedUrl: plain.body['embedUrl'] }).toEqual(plain.body)
  })

  it('appends nothing for webrtc, and asks nothing for a caller bound to no device', async () => {
    const webrtc = await exchange(async () => 'webrtc')
    expect(webrtc.body['embedUrl']).not.toContain('live=')
    server?.close()
    const read = vi.fn(async () => 'hub' as const)
    const unbound = await exchange(read, false)
    expect(unbound.body['embedUrl']).not.toContain('live=')
    expect(read).not.toHaveBeenCalled()
  })

  it('still answers when the choice cannot be read, without the parameter, and logs it', async () => {
    const out = await exchange(async () => {
      throw new Error('no such method')
    })
    expect(out.status).toBe(200)
    expect(out.body['embedUrl']).not.toContain('live=')
    expect(out.warned).toContain('no such method')
  })

  it('a device that says auto follows the word of the hub at that exchange', async () => {
    let word: 'hub' | 'webrtc' = 'hub'
    const auto = async () => 'auto' as const
    const first = await exchange(auto, true, async () => word)
    expect(first.body['embedUrl']).toContain('&live=hub')
    server?.close()
    word = 'webrtc'
    const second = await exchange(auto, true, async () => word)
    expect(second.body['embedUrl']).not.toContain('live=')
  })

  it('auto with a word that cannot be read is webrtc, and it is logged', async () => {
    const out = await exchange(
      async () => 'auto',
      true,
      async () => {
        throw new Error('no broker')
      },
    )
    expect(out.status).toBe(200)
    expect(out.body['embedUrl']).not.toContain('live=')
    expect(out.warned).toContain('no broker')
  })

  it('a chosen protocol asks for no word', async () => {
    const read = vi.fn(async () => 'hub' as const)
    await exchange(async () => 'webrtc', true, read)
    expect(read).not.toHaveBeenCalled()
  })
})
